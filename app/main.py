"""HTTP-слой ReCoin."""

from __future__ import annotations

import logging
import os
import random
import re
import time
from threading import BoundedSemaphore
from datetime import datetime
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Any, Iterator

import anyio
from fastapi import BackgroundTasks, Cookie, Depends, FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile as MultipartFile
from starlette.formparsers import MultiPartException
from starlette.requests import Request

from . import agent, analytics, auth, fallback, history, ios_preview, mailer, netting, portfolio
from .categorizer import categorize_all, clean_merchant
from .config import data_dir, get_settings
from .models import KIND_PERSON, UNIDENTIFIED_SBP, Transaction
from .parser import parse_statement
from .session_storage import SessionInUse, SharedSessions

log = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent
# Выписка за год занимает единицы мегабайтов. Предел держится низким:
# разбор крупного файла упирается в память сервера.
MAX_UPLOAD_BYTES = 12 * 1024 * 1024
MAX_UPLOAD_FILES = 4
MAX_UPLOAD_REQUEST_BYTES = MAX_UPLOAD_BYTES * MAX_UPLOAD_FILES + 1024 * 1024
UPLOAD_QUEUE_TIMEOUT = 8
UPLOAD_BUSY = "Очередь разбора занята. Повторите загрузку."
UPLOAD_TOO_LARGE = "Суммарный размер файлов превышает 48 МБ."
_upload_slots = BoundedSemaphore(3)
_upload_worker = anyio.CapacityLimiter(1)
SESSION_TTL_SECONDS = 60 * 60 * 3
MAX_SESSIONS = 200
AUTH_COOKIE = "recoin_auth"
MAX_FEEDBACK_LENGTH = 4000
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_AVATAR_BYTES = 2 * 1024 * 1024
# Копии отзывов на случай, когда письмо не уходит.
FEEDBACK_DIR = data_dir() / "feedback"

app = FastAPI(title="ReCoin")
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")
templates = Jinja2Templates(directory=BASE_DIR / "templates")
auth.init_db()
ios_preview.init_db()
app.include_router(ios_preview.router)


@dataclass
class Session:
    """Данные одного пользователя. Живут в памяти и стираются по времени."""

    created: float = field(default_factory=time.time)
    statements: list[portfolio.Statement] = field(default_factory=list)
    account_types: dict[str, str] = field(default_factory=dict)
    account_owner: dict[str, str] = field(default_factory=dict)  # "чей это счёт": self | other
    merge_groups: dict[str, str] = field(default_factory=dict)
    answers: dict[str, str] = field(default_factory=dict)
    questions: list[dict] = field(default_factory=list)
    ai_used: bool = False


# Разобранные выписки живут в памяти процесса и привязаны к пользователю:
# на диск финансовые данные не пишутся вообще.
_sessions: dict[int, Session] = {}
_shared_sessions: SharedSessions | None = None
if session_directory := os.getenv("RECOIN_SESSION_DIR"):
    directory = Path(session_directory).resolve()
    if directory.parent != Path("/dev/shm"):
        raise RuntimeError("Рабочие сеансы должны храниться в отдельном каталоге /dev/shm.")
    _shared_sessions = SharedSessions(directory, SESSION_TTL_SECONDS, MAX_SESSIONS)


def _cleanup() -> None:
    now = time.time()
    stale = [k for k, s in _sessions.items() if now - s.created > SESSION_TTL_SECONDS]
    for key in stale:
        _sessions.pop(key, None)
    while len(_sessions) > MAX_SESSIONS:
        oldest = min(_sessions, key=lambda k: _sessions[k].created)
        _sessions.pop(oldest, None)


def _require_user(token: str | None) -> auth.User:
    user = auth.user_for_token(token)
    if user is None:
        raise HTTPException(status_code=401, detail="Нужно войти в аккаунт")
    return user


def _get_session(user: auth.User) -> Session:
    _cleanup()
    session = _sessions.get(user.id)
    if session is None:
        session = Session()
        _sessions[user.id] = session
    return session


def _analysis_session(recoin_auth: str | None = Cookie(default=None)) -> Iterator[Session]:
    user = _require_user(recoin_auth)
    if _shared_sessions is None:
        yield _get_session(user)
        return
    try:
        with _shared_sessions.open(recoin_auth, Session) as session:
            yield session
    except SessionInUse as exc:
        raise HTTPException(status_code=409, detail="Разбор ещё обрабатывается. Повторите попытку.") from exc


AnalysisSession = Annotated[Session, Depends(_analysis_session, scope="function")]


def _require_statements(session: Session) -> None:
    if not session.statements:
        raise HTTPException(status_code=400, detail="Сессия разбора завершилась. Загрузите выписку ещё раз.")


def _money(value: Decimal | int | float) -> int:
    return int(round(float(value)))


def _kopecks(value: Decimal) -> int:
    return int(round(value * 100))


def _mask_account_numbers(text: str) -> str:
    return re.sub(
        r"(?<!\w)\+?\d(?:[\s()-]*\d){5,}(?!\w)",
        lambda match: "•••• " + re.sub(r"\D", "", match[0])[-4:],
        text,
    )


def _account_examples(transactions: list[Transaction]) -> list[dict[str, Any]]:
    distinct = {
        (tx.date, tx.amount, tx.description, tx.card, tx.source_contract): tx
        for tx in transactions if tx.amount
    }
    examples = []
    for tx in random.sample(list(distinct.values()), min(3, len(distinct))):
        examples.append({
            "date": tx.date.strftime("%d.%m.%Y"),
            "time": tx.date.strftime("%H:%M") if tx.date.hour or tx.date.minute else None,
            "amount": _kopecks(tx.amount),
            "description": _mask_account_numbers(tx.description),
            "card": tx.card[-4:] if tx.card else None,
            "source_account": tx.source_contract[-4:] if tx.source_contract else None,
        })
    return examples


def _asset_version() -> str:
    """Метка для адресов стилей и скриптов.

    Без неё браузер продолжает отдавать файлы из своего хранилища, и правки
    в оформлении не видны до принудительного обновления страницы.
    """
    static = BASE_DIR / "static"
    try:
        newest = max(item.stat().st_mtime for item in static.iterdir() if item.is_file())
    except (OSError, ValueError):
        return "0"
    return str(int(newest))


def _language(value: str | None) -> str:
    """Язык интерфейса из куки. Всё, кроме английского, считается русским."""
    return "en" if (value or "").strip().lower() == "en" else "ru"


def _build_state(session: Session) -> dict[str, Any]:
    """Пересчитать всё от загруженных выписок до готовых цифр."""
    folio = portfolio.build(session.statements)
    result = netting.compute(
        folio.transactions,
        account_types=session.account_types,
        merge_groups=session.merge_groups,
        account_owner=session.account_owner,
        linked_contracts=folio.contracts,
    )

    # Мерчанты, которых не осилил словарь, доразбираются моделью.
    unknown = sorted({
        clean_merchant(t.description)
        for t in result.purchases
        if t.amount < 0 and t.category == "Прочее"
    })
    if unknown:
        mapping = agent.categorize_merchants(unknown)
        if mapping:
            session.ai_used = True
            for tx in result.purchases:
                if tx.category == "Прочее":
                    tx.category = mapping.get(clean_merchant(tx.description), "Прочее")

    start, end = folio.period
    report = analytics.analyze(folio.transactions, result, start, end)

    def _account_row(party, with_type: bool = False) -> dict[str, Any]:
        row = {
            "key": party.key,
            "title": party.title,
            "incoming": _money(party.incoming),
            "outgoing": _money(party.outgoing),
            "netto": _money(party.netto),
            "count": party.count,
            "examples": _account_examples(party.transactions),
        }
        if with_type:
            row["type"] = party.account_type
        return row

    # Счета – только те, что реально нужно показать пользователю:
    # с заметным оборотом, опознанные как свои (сразу можно выбрать тип),
    # либо ждущие уточнения "чей это счёт" или загрузки второй выписки.
    # Переводы людям сюда не попадают – они зачитываются автоматически,
    # без отдельного экрана (счета – это про счета, переводы – про переводы).
    accounts = [_account_row(p, with_type=True) for p in result.accounts_to_classify()]
    pending_accounts = [_account_row(p) for p in result.accounts_pending_choice()]
    awaiting_statements = [_account_row(p) for p in result.accounts_pending_upload()]

    return {
        "analysis": report,
        "netting": result,
        "portfolio": folio,
        "payload": {
            "statements": [
                {
                    "label": s.label,
                    "contract": s.report.contract,
                    "period": (
                        f"{s.report.period_start:%d.%m.%Y} – {s.report.period_end:%d.%m.%Y}"
                        if s.report.period_start else ""
                    ),
                    "parsed": s.report.parsed,
                    "bank": s.report.bank,
                    "source": s.report.source,
                    "warnings": s.report.warnings,
                    "reconciliation": {
                        key: _kopecks(delta) for key, delta in s.report.reconciliation.items()
                    },
                }
                for s in session.statements
            ],
            "notes": folio.notes,
            "internal_pairs": folio.internal_pairs,
            "internal_volume": _money(folio.internal_volume),
            "totals": {
                "gross_expense": _money(report.gross_expense),
                "net_expense": _money(report.net_expense),
                "living_expense": _money(report.living_expense),
                "per_month": _money(report.living_expense / report.months),
                "income": _money(report.income),
                "refunded": _kopecks(result.refunded),
                "average_check": _money(report.average_check),
                "operations": report.transactions_count,
                "optional": _money(report.optional_amount),
                "optional_share": round(report.optional_share, 1),
                "weekend_share": round(report.weekend_share, 1),
                "saved_to_savings": _money(report.saved_to_savings),
                "debt_repaid": _money(report.debt_repaid),
                "debt_increased": _money(report.debt_increased),
                "lent_not_returned": _money(report.lent_not_returned),
                "months": float(round(report.months, 1)),
            },
            "categories": [
                {"name": r.name, "amount": _money(r.amount), "share": round(r.share, 1), "count": r.count}
                for r in report.categories
            ],
            "merchants": [
                {"name": r.name, "amount": _money(r.amount), "count": r.count, "category": r.category}
                for r in report.top_merchants
            ],
            "biggest": [
                {
                    "name": clean_merchant(t.description),
                    "amount": _money(t.abs_amount),
                    "date": t.date.strftime("%d.%m.%Y"),
                    "category": t.category,
                }
                for t in report.biggest
            ],
            "regulars": [
                {
                    "name": r.merchant,
                    "average": _money(r.average),
                    "count": r.count,
                    "per_year": _money(r.per_year),
                    "category": r.category,
                }
                for r in report.regulars
            ],
            "monthly": [{"month": m, "amount": _money(v)} for m, v in report.monthly],
            "months_detail": [
                {
                    "key": row.key,
                    "label": row.label,
                    "amount": _money(row.amount),
                    "count": row.count,
                    "top_category": row.top_category,
                    "top_amount": _money(row.top_amount),
                    "delta": round(row.delta, 1) if row.delta is not None else None,
                }
                for row in report.months_detail
            ],
            "accounts": accounts,
            "pending_accounts": pending_accounts,
            "awaiting_statements": awaiting_statements,
            "ai": session.ai_used,
        },
    }


@app.get("/", response_class=HTMLResponse)
async def index(request: Request, recoin_auth: str | None = Cookie(default=None)):
    """Гостю – витрина, вошедшему – сразу рабочий кабинет."""
    if auth.user_for_token(recoin_auth):
        return RedirectResponse("/app", status_code=303)
    return templates.TemplateResponse(
        request, "landing.html", {
            "request": request, "v": _asset_version(),
            "neu_preview": os.getenv("RECOIN_NEU_PREVIEW") == "1",
        }
    )


@app.get("/ios", response_class=HTMLResponse)
def ios_landing(request: Request):
    return templates.TemplateResponse(
        request, "ios.html", {"v": _asset_version()}
    )


@app.get("/app", response_class=HTMLResponse)
async def workspace(request: Request, recoin_auth: str | None = Cookie(default=None)):
    user = auth.user_for_token(recoin_auth)
    if user is None:
        return RedirectResponse("/", status_code=303)
    return templates.TemplateResponse(
        request,
        "app.html",
        {
            "request": request,
            "v": _asset_version(),
            "neu_preview": os.getenv("RECOIN_NEU_PREVIEW") == "1",
            "user": {"name": user.name, "email": user.email, "initials": user.initials},
        },
    )


def _auth_response(user: auth.User) -> JSONResponse:
    token = auth.start_session(user.id)
    response = JSONResponse({"ok": True, "user": {"name": user.name, "email": user.email}})
    response.set_cookie(
        AUTH_COOKIE,
        token,
        httponly=True,
        samesite="lax",
        secure=get_settings().https_only,
        max_age=auth.SESSION_TTL_SECONDS,
    )
    return response


@app.post("/api/auth/register")
async def register(body: dict):
    password = body.get("password", "")
    if password != body.get("password_repeat", password):
        raise HTTPException(status_code=400, detail="Пароли не совпадают.")
    try:
        user = auth.register(
            email=body.get("email", ""),
            password=password,
            name=body.get("name", ""),
        )
    except auth.AuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _auth_response(user)


@app.post("/api/auth/reset/request")
async def reset_request(body: dict, background: BackgroundTasks,
                        recoin_lang: str | None = Cookie(default=None)):
    """Выслать код восстановления на почту."""
    email = body.get("email", "")
    issued = auth.create_reset_code(email)

    if issued is not None:
        code, name = issued
        # Письмо уходит после ответа: недоступный почтовый сервер отвечает
        # не сразу, и пользователь ждал бы окончания попытки.
        background.add_task(
            mailer.send_reset_code,
            auth.normalize_email(email),
            code,
            name,
            _language(recoin_lang),
        )

    # Ответ одинаковый независимо от того, есть такая почта или нет,
    # иначе по нему можно перебирать зарегистрированные адреса.
    return JSONResponse({
        "ok": True,
        "message": "Если такая почта зарегистрирована, код отправлен на неё.",
        "mail_configured": mailer.smtp_configured(),
    })


@app.post("/api/auth/reset/confirm")
async def reset_confirm(body: dict):
    """Сменить пароль по коду из письма."""
    password = body.get("password", "")
    if password != body.get("password_repeat", password):
        raise HTTPException(status_code=400, detail="Пароли не совпадают.")
    try:
        user = auth.reset_password(
            email=body.get("email", ""),
            code=body.get("code", ""),
            new_password=password,
        )
    except auth.AuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _auth_response(user)


@app.post("/api/auth/login")
async def login(body: dict):
    try:
        user = auth.authenticate(body.get("email", ""), body.get("password", ""))
    except auth.AuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _auth_response(user)


@app.post("/api/auth/logout")
async def logout(recoin_auth: str | None = Cookie(default=None)):
    auth.end_session(recoin_auth)
    response = JSONResponse({"ok": True})
    response.delete_cookie(AUTH_COOKIE)
    return response


@app.get("/api/auth/me")
async def me(recoin_auth: str | None = Cookie(default=None)):
    user = auth.user_for_token(recoin_auth)
    if user is None:
        return JSONResponse({"authorized": False})
    return JSONResponse({
        "authorized": True,
        "user": {"name": user.name, "email": user.email, "initials": user.initials},
    })


@app.get("/api/status")
async def status(recoin_auth: str | None = Cookie(default=None)):
    settings = get_settings()
    user = auth.user_for_token(recoin_auth)
    return {
        "ai": settings.ai_available,
        "model": settings.model if settings.ai_available else None,
        "endpoint": "ai.api.cloud.yandex.net" if settings.use_yandex else (settings.base_url or "api.anthropic.com"),
        "authorized": user is not None,
    }


@app.post("/api/upload")
async def upload(
    request: Request,
    session: AnalysisSession,
):
    """Загрузка одной или нескольких выписок."""
    content_length = request.headers.get("content-length", "0")
    if content_length.isascii() and content_length.isdecimal():
        if len(content_length) > 12 or int(content_length) > MAX_UPLOAD_REQUEST_BYTES:
            raise HTTPException(status_code=413, detail=UPLOAD_TOO_LARGE)

    if not _upload_slots.acquire(blocking=False):
        raise HTTPException(status_code=429, detail=UPLOAD_BUSY, headers={"Retry-After": str(UPLOAD_QUEUE_TIMEOUT)})
    try:
        try:
            with anyio.fail_after(UPLOAD_QUEUE_TIMEOUT):
                await _upload_worker.acquire()
        except TimeoutError as exc:
            raise HTTPException(
                status_code=429, detail=UPLOAD_BUSY, headers={"Retry-After": str(UPLOAD_QUEUE_TIMEOUT)}
            ) from exc
        try:
            return await _read_upload(request, session)
        finally:
            _upload_worker.release()
    finally:
        _upload_slots.release()


async def _read_upload(request: Request, session: Session) -> JSONResponse:
    bytes_read = 0

    async def receive():
        nonlocal bytes_read
        message = await request.receive()
        bytes_read += len(message.get("body", b""))
        if bytes_read > MAX_UPLOAD_REQUEST_BYTES:
            raise MultiPartException(UPLOAD_TOO_LARGE)
        return message

    if request.headers.get("content-type", "").partition(";")[0].lower().strip() != "multipart/form-data":
        raise HTTPException(status_code=400, detail="Добавьте PDF-выписку.")
    limited = Request(request.scope, receive=receive)
    try:
        async with limited.form(max_files=MAX_UPLOAD_FILES, max_fields=64) as form:
            files = form.getlist("files")
            if not files or not all(isinstance(file, MultipartFile) for file in files):
                raise HTTPException(status_code=400, detail="Добавьте PDF-выписку.")
            replace = {value for value in form.getlist("replace") if isinstance(value, str)}
            return await _upload_statements(files, replace, session)
    except HTTPException as exc:
        if exc.detail == UPLOAD_TOO_LARGE:
            raise HTTPException(status_code=413, detail=UPLOAD_TOO_LARGE) from exc
        if str(exc.detail).startswith("Too many files"):
            raise HTTPException(status_code=400, detail=f"Можно загрузить до {MAX_UPLOAD_FILES} файлов за раз.") from exc
        raise


async def _upload_statements(files: list[MultipartFile], replace: set[str], session: Session) -> JSONResponse:
    accepted = 0
    problems: list[str] = []
    conflicts = []

    for index, upload_file in enumerate(files):
        if upload_file.size is not None and upload_file.size > MAX_UPLOAD_BYTES:
            problems.append(f"{upload_file.filename}: файл больше 12 МБ")
            continue
        raw = await upload_file.read(MAX_UPLOAD_BYTES + 1)
        if len(raw) > MAX_UPLOAD_BYTES:
            problems.append(f"{upload_file.filename}: файл больше 12 МБ")
            continue
        if not raw[:5].startswith(b"%PDF"):
            problems.append(f"{upload_file.filename}: это не PDF")
            continue

        try:
            # Разбор занимает процессор на секунды. В отдельном потоке он
            # не задерживает остальные запросы к приложению.
            transactions, report = await run_in_threadpool(parse_statement, raw)
        except Exception as exc:  # noqa: BLE001 – пользователю нужен понятный текст
            log.exception("разбор не удался")
            problems.append(f"{upload_file.filename}: не удалось прочитать ({exc})")
            continue
        finally:
            # Содержимое файла больше не нужно, а при нескольких выписках
            # подряд оно иначе держалось бы в памяти до конца обработки.
            del raw

        if not transactions:
            problems.append(
                f"{upload_file.filename}: операции не найдены. "
                f"Возможно, это скан или выписка неподдерживаемого банка."
            )
            continue

        report.source = upload_file.filename or "выписка"
        statement = portfolio.Statement(
            report=report,
            transactions=await run_in_threadpool(categorize_all, transactions),
        )
        overlapping = [old for old in session.statements if statement.overlaps(old)]
        overlapping_ids = {old.upload_id for old in overlapping}
        partial = [old for old in overlapping if old.bounds != statement.bounds]
        if partial and (len(files) != 1 or replace != overlapping_ids):
            conflicts.append({
                "index": index,
                "source": report.source,
                "previous": [
                    {"id": old.upload_id, "source": old.report.source or old.label}
                    for old in overlapping
                ],
            })
            continue

        session.statements = [
            old for old in session.statements if old.upload_id not in overlapping_ids
        ]
        session.statements.append(statement)
        accepted += 1

    if not session.statements:
        raise HTTPException(status_code=400, detail="; ".join(problems) or "Не удалось разобрать файлы")

    state = await run_in_threadpool(_build_state, session)
    payload = state["payload"]
    payload["problems"] = problems
    payload["accepted"] = accepted
    payload["conflicts"] = conflicts
    return JSONResponse(payload)


@app.post("/api/accounts")
def set_accounts(body: dict, session: AnalysisSession):
    """Пользователь уточняет назначение своих счетов: тип известного счёта
    (вклад/кредит/другое) или ответ на вопрос "чей это счёт" для неопознанного."""
    _require_statements(session)

    types = body.get("account_types") or {}
    merges = body.get("merge_groups") or {}
    owner = body.get("account_owner") or {}

    allowed_types = {netting.ACC_SAVINGS, netting.ACC_CREDIT, netting.ACC_NEUTRAL, netting.ACC_UNKNOWN}
    session.account_types = {k: v for k, v in types.items() if v in allowed_types}
    session.merge_groups = {k: v for k, v in merges.items() if isinstance(v, str)}
    allowed_owner = {netting.OWNER_SELF, netting.OWNER_OTHER}
    session.account_owner = {k: v for k, v in owner.items() if v in allowed_owner}

    state = _build_state(session)
    payload = state["payload"]
    payload["spending_breakdown"] = _spending_breakdown(state["portfolio"], state["netting"])
    return JSONResponse(payload, headers={"Cache-Control": "no-store"})


@app.get("/api/history")
def get_history(recoin_auth: str | None = Cookie(default=None)):
    user = _require_user(recoin_auth)
    return JSONResponse(auth.read_analysis_history(user.id), headers={"Cache-Control": "no-store"})


@app.put("/api/history")
def put_history(entry: history.HistoryEntry, imported: bool = False,
                recoin_auth: str | None = Cookie(default=None)):
    user = _require_user(recoin_auth)
    if entry.created > int(time.time() * 1000) + 24 * 60 * 60 * 1000:
        raise HTTPException(status_code=400, detail="Проверьте дату и время устройства.")
    if len(entry.model_dump_json()) > 200_000:
        raise HTTPException(status_code=413, detail="Разбор слишком велик для сохранения.")
    snapshot = entry.model_dump(exclude_none=True)
    snapshot.setdefault("report", None)
    saved, cleared_at = auth.write_analysis_history(user.id, snapshot, imported)
    return JSONResponse({"entry": saved, "cleared_at": cleared_at}, headers={"Cache-Control": "no-store"})


@app.delete("/api/history")
def delete_history(recoin_auth: str | None = Cookie(default=None)):
    user = _require_user(recoin_auth)
    return JSONResponse({"cleared_at": auth.clear_analysis_history(user.id)}, headers={"Cache-Control": "no-store"})


def _spending_breakdown(folio: portfolio.Portfolio, result: netting.NettingResult) -> dict[str, Any]:
    sources = {}
    for statement in folio.statements:
        source = statement.report.source
        label = f"{source} · {statement.label}" if source and statement.contract else statement.label
        sources.update((id(tx), _mask_account_numbers(label)) for tx in statement.transactions)

    def group(kind: str, title: str, reason: str, counted: Decimal, transactions: list[Transaction]) -> dict:
        debits = sum((tx.abs_amount for tx in transactions if tx.is_expense), Decimal(0))
        return {
            "kind": kind,
            "title": _mask_account_numbers(title),
            "reason": reason,
            "debited": _kopecks(debits),
            "counted": _kopecks(counted),
            "operations": [
                {
                    "date": tx.date.strftime("%d.%m.%Y"),
                    "description": _mask_account_numbers(tx.description),
                    "source": sources[id(tx)],
                    "amount": _kopecks(tx.amount),
                }
                for tx in transactions
            ],
        }

    groups = []
    direct_debits = [tx for tx in result.purchases if tx.is_expense]
    if direct_debits:
        groups.append(group(
            "purchase",
            "Покупки и другие списания",
            "Суммы этих списаний полностью включены в итог.",
            result.net_expense - result.transfer_expense + result.refunded,
            direct_debits,
        ))
    if result.refunds:
        groups.append(group(
            "refund",
            "Возвраты покупок",
            "Возвраты уменьшают траты в периоде зачисления.",
            -result.refunded,
            result.refunds,
        ))

    account_reasons = {
        netting.ACC_SAVINGS: "Движение по накопительному счёту исключено из трат.",
        netting.ACC_CREDIT: "В итог включено погашение долга за вычетом поступлений с кредитного счёта.",
        netting.ACC_NEUTRAL: "Переводы по своему счёту исключены из трат.",
        netting.ACC_UNKNOWN: "Переводы по счёту без указанного типа исключены из трат.",
    }
    for party in result.counterparties.values():
        if not party.outgoing:
            continue
        if party.override == netting.OVERRIDE_IGNORE:
            reason = "Группа исключена из расчёта."
        elif party.key == UNIDENTIFIED_SBP:
            reason = "Банк не указал контрагента. Эти переводы объединены, итог рассчитан по общему остатку."
        elif party.kind == KIND_PERSON:
            reason = (
                "Суммы этих списаний полностью включены в итог."
                if party.override == netting.OVERRIDE_EXPENSE
                else "В итог входит непокрытый остаток по этому получателю. Разница до одного рубля включительно считается нулём."
            )
        elif party.pending:
            reason = "Переводы исключены до уточнения счёта или загрузки его выписки."
        else:
            reason = account_reasons[party.account_type]
        kind = "unknown" if party.key == UNIDENTIFIED_SBP else party.kind
        groups.append(group(kind, party.title, reason, party.counted_expense, party.transactions))

    if folio.paired_transfers:
        paired = group(
            "paired",
            "Переводы между загруженными счетами",
            "У каждого перевода есть списание и встречное зачисление. Обе операции исключены из трат.",
            Decimal(0),
            [tx for pair in reversed(folio.paired_transfers) for tx in pair],
        )
        for index, row in enumerate(paired["operations"]):
            row["pair"] = index // 2 + 1
        groups.append(paired)

    return {
        "debited": _kopecks(result.gross_expense + folio.internal_volume),
        "counted": _kopecks(result.net_expense),
        "groups": groups,
    }


@app.post("/api/questions")
def questions(session: AnalysisSession,
                    recoin_lang: str | None = Cookie(default=None)):
    """Вопросы под конкретные цифры пользователя."""
    _require_statements(session)

    state = _build_state(session)
    report: analytics.Analysis = state["analysis"]

    items = agent.generate_questions(analytics.to_summary(report), _language(recoin_lang))
    if items:
        session.ai_used = True
    else:
        items = fallback.generate_questions(report)

    session.questions = items
    return JSONResponse({"questions": items, "ai": bool(session.ai_used)})


@app.post("/api/report")
def build_report(body: dict, session: AnalysisSession,
                       recoin_lang: str | None = Cookie(default=None)):
    """Итоговый разбор с учётом ответов пользователя."""
    _require_statements(session)

    answers = body.get("answers") or {}
    session.answers = {str(k): str(v)[:500] for k, v in answers.items()}

    state = _build_state(session)
    report: analytics.Analysis = state["analysis"]

    # Вопросы вместе с ответами – чтобы модель видела, на что именно ответили.
    labelled = {}
    for question in session.questions:
        key = question.get("id")
        if key in session.answers:
            labelled[question.get("text", key)] = session.answers[key]

    result = agent.build_report(
        analytics.to_summary(report),
        labelled or session.answers,
        _language(recoin_lang),
    )
    if result:
        session.ai_used = True
        result["offline"] = False
    else:
        result = fallback.build_report(report, session.answers)

    return JSONResponse(result)


MONTHS_RU = [
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
]


def _profile_payload(user: auth.User) -> dict[str, Any]:
    when = ""
    if user.created_at:
        moment = datetime.fromtimestamp(user.created_at)
        when = f"{moment.day} {MONTHS_RU[moment.month - 1]} {moment.year}"
    return {
        "name": user.name,
        "email": user.email,
        "initials": user.initials,
        "registered": when,
        # Адрес меняется вместе с картинкой, иначе браузер показывал бы прежнюю.
        "avatar": f"/avatar/{user.id}?v={int(user.avatar_version)}" if user.has_avatar else None,
    }


@app.get("/api/profile")
async def profile(recoin_auth: str | None = Cookie(default=None)):
    return JSONResponse(_profile_payload(_require_user(recoin_auth)))


@app.get("/avatar/{user_id}")
async def avatar(user_id: int):
    """Картинка профиля. Хранится в базе, поэтому переживает перезапуск."""
    picture = auth.get_avatar(user_id)
    if picture is None:
        raise HTTPException(status_code=404, detail="Картинка не загружена")
    data, mime = picture
    return Response(content=data, media_type=mime,
                    headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.post("/api/profile/avatar")
async def set_avatar(
    image: UploadFile = File(...),
    recoin_auth: str | None = Cookie(default=None),
):
    user = _require_user(recoin_auth)

    raw = await image.read()
    if len(raw) > MAX_AVATAR_BYTES:
        raise HTTPException(status_code=400, detail="Картинка больше 2 МБ.")
    suffix = Path(image.filename or "").suffix.lower()
    mimes = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
             ".webp": "image/webp", ".gif": "image/gif"}
    if suffix not in mimes:
        raise HTTPException(status_code=400, detail="Подойдут png, jpg, webp и gif.")

    auth.set_avatar(user.id, raw, mimes[suffix])
    return JSONResponse(_profile_payload(auth.user_by_id(user.id)))


@app.delete("/api/profile/avatar")
async def drop_avatar(recoin_auth: str | None = Cookie(default=None)):
    user = _require_user(recoin_auth)
    auth.clear_avatar(user.id)
    return JSONResponse(_profile_payload(auth.user_by_id(user.id)))


@app.post("/api/feedback")
async def feedback(
    background: BackgroundTasks,
    text: str = Form(...),
    image: UploadFile | None = File(default=None),
    recoin_auth: str | None = Cookie(default=None),
    recoin_lang: str | None = Cookie(default=None),
):
    """Отзыв пользователя. Уходит письмом, копия остаётся на диске."""
    user = _require_user(recoin_auth)

    text = (text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Напишите, что хотите сообщить.")
    if len(text) > MAX_FEEDBACK_LENGTH:
        raise HTTPException(status_code=400, detail="Слишком длинный текст, сократите его.")

    attachment = None
    if image is not None and image.filename:
        raw = await image.read()
        if len(raw) > MAX_IMAGE_BYTES:
            raise HTTPException(status_code=400, detail="Картинка больше 5 МБ.")
        suffix = Path(image.filename).suffix.lower()
        if suffix not in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
            raise HTTPException(status_code=400, detail="Поддерживаются картинки png, jpg, webp и gif.")
        attachment = (f"otzyv{suffix}", raw)

    # Копия на диске нужна, чтобы отзыв не пропал, если почта не настроена
    # или письмо не ушло.
    stamp = time.strftime("%Y%m%d-%H%M%S")
    folder = FEEDBACK_DIR / f"{stamp}-{user.id}"
    try:
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "otzyv.txt").write_text(
            f"От кого: {user.name} <{user.email}>\nКогда: {stamp}\n\n{text}\n",
            encoding="utf-8",
        )
        if attachment:
            (folder / attachment[0]).write_bytes(attachment[1])
        saved = True
    except OSError as exc:
        log.warning("Отзыв не сохранён: %s", exc)
        saved = False

    if not saved:
        raise HTTPException(status_code=500, detail="Отзыв не удалось сохранить. Попробуйте позже.")

    # Письмо уходит после ответа: недоступный почтовый сервер отвечает
    # не сразу, и пользователь ждал бы окончания попытки.
    background.add_task(mailer.send_feedback, text, f"{user.name} <{user.email}>", attachment)

    return JSONResponse({"ok": True})


@app.post("/api/reset")
def reset(recoin_auth: str | None = Cookie(default=None)):
    """Забыть загруженные выписки, не выходя из аккаунта."""
    user = _require_user(recoin_auth)
    if _shared_sessions is None:
        _sessions.pop(user.id, None)
    else:
        try:
            _shared_sessions.clear(recoin_auth)
        except SessionInUse as exc:
            raise HTTPException(status_code=409, detail="Разбор ещё обрабатывается. Повторите попытку.") from exc
    return {"ok": True}
