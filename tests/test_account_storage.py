import os
import time
from datetime import datetime
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import auth
from app.backup_accounts import backup
from app.models import ParseReport, Transaction
from app.migrate_accounts import migrate
from app.session_storage import SharedSessions


@pytest.fixture
def local_db(tmp_path, monkeypatch):
    monkeypatch.delenv("RECOIN_DATABASE_URL", raising=False)
    monkeypatch.delenv("RECOIN_CLEAR_ACCOUNTS", raising=False)
    path = tmp_path / "accounts.db"
    monkeypatch.setattr(auth, "DB_PATH", path)
    monkeypatch.setattr(auth, "RESET_MARKER", tmp_path / ".accounts-cleared")
    auth.init_db()
    return path


def test_sqlite_account_survives_initialization(local_db):
    original = auth.register("test@example.org", "ExamplePass!1", "Тест")
    auth.init_db()
    assert auth.authenticate(original.email, "ExamplePass!1") == original


def test_register_preserves_existing_account_on_duplicate(local_db):
    original = auth.register("duplicate@example.org", "ExamplePass!1", "Тест")
    with pytest.raises(auth.AuthError, match="уже зарегистрирована"):
        auth.register(original.email, "OtherPass!2", "Другое имя")
    assert auth.authenticate(original.email, "ExamplePass!1") == original


def test_sqlite_backup_can_restore_login(local_db, monkeypatch):
    original = auth.register("backup@example.org", "ExamplePass!1", "Тест")
    token = auth.start_session(original.id)
    snapshot = local_db.parent / "backup.db"
    backup(local_db, snapshot)

    monkeypatch.setattr(auth, "DB_PATH", snapshot)
    auth.init_db()
    assert auth.authenticate(original.email, "ExamplePass!1") == original
    assert auth.user_for_token(token) == original


def test_reset_code_is_blocked_after_five_failed_attempts(local_db):
    user = auth.register("reset@example.org", "ExamplePass!1", "Тест")
    code, _ = auth.create_reset_code(user.email)
    wrong_code = "000000" if code != "000000" else "111111"
    for left in range(4, 0, -1):
        with pytest.raises(auth.AuthError, match=f"Осталось попыток: {left}"):
            auth.reset_password(user.email, wrong_code, "NewPassword!2")
    with pytest.raises(auth.AuthError, match="Попытки исчерпаны"):
        auth.reset_password(user.email, wrong_code, "NewPassword!2")
    with pytest.raises(auth.AuthError, match="Слишком много попыток"):
        auth.reset_password(user.email, code, "NewPassword!2")

    fresh_code, _ = auth.create_reset_code(user.email)
    assert auth.reset_password(user.email, fresh_code, "NewPassword!2") == user


def test_analysis_history_syncs_across_sessions_and_does_not_restore_deleted_entries(local_db):
    from app.main import app

    user = auth.register("history@example.org", "ExamplePass!1", "Тест")
    other = auth.register("other-history@example.org", "ExamplePass!1", "Тест")
    created = int(time.time() * 1000)
    entry = {
        "id": str(uuid4()), "created": created, "when": "08.12.2026",
        "period": "Декабрь 2026", "spent": 100,
        "dash": {
            "totals": {"net_expense": 100},
            "statements": [{"period": "01.12.2026 – 08.12.2026", "source": "private.pdf"}],
            "pending_accounts": [{"key": "full-account-number"}],
            "spending_breakdown": {"debited": 10000, "counted": 10000, "groups": [{"operations": [1]}]},
        },
        "report": None,
    }
    with TestClient(app) as first, TestClient(app) as second, TestClient(app) as outsider:
        first.cookies.set("recoin_auth", auth.start_session(user.id))
        second.cookies.set("recoin_auth", auth.start_session(user.id))
        assert outsider.get("/api/history").status_code == 401
        outsider.cookies.set("recoin_auth", auth.start_session(other.id))

        assert first.put("/api/history", json=entry).status_code == 200
        completed = {**entry, "report": {"score": 0}}
        assert second.put("/api/history?imported=true", json=completed).status_code == 200
        assert first.put("/api/history?imported=true", json=entry).status_code == 200
        auth.init_db()
        synced = first.get("/api/history").json()["entries"]
        assert len(synced) == 1 and synced[0]["report"]["score"] == 0
        assert synced[0]["dash"]["statements"] == [{"period": "01.12.2026 – 08.12.2026"}]
        assert "pending_accounts" not in synced[0]["dash"]
        assert "groups" not in synced[0]["dash"]["spending_breakdown"]
        assert outsider.get("/api/history").json()["entries"] == []

        assert second.delete("/api/history").status_code == 200
        assert first.put("/api/history?imported=true", json=completed).json()["entry"] is None
        assert first.get("/api/history").json()["entries"] == []


def test_statement_remains_available_when_a_different_worker_handles_the_review(local_db, monkeypatch):
    from app import main

    session_directory = local_db.parent / "shared-analysis"
    first_worker = SharedSessions(session_directory, main.SESSION_TTL_SECONDS, main.MAX_SESSIONS)
    second_worker = SharedSessions(session_directory, main.SESSION_TTL_SECONDS, main.MAX_SESSIONS)
    user = auth.register("workers@example.org", "ExamplePass!1", "Тест")
    monkeypatch.setattr(main, "parse_statement", lambda _: (
        [Transaction(datetime(2026, 12, 7), Decimal("-123.45"), "Magnit")],
        ParseReport(parsed=1),
    ))
    with TestClient(main.app) as client, TestClient(main.app) as other_login:
        client.cookies.set("recoin_auth", auth.start_session(user.id))
        other_login.cookies.set("recoin_auth", auth.start_session(user.id))
        monkeypatch.setattr(main, "_shared_sessions", first_worker)
        upload = client.post("/api/upload", files={"files": ("test.pdf", b"%PDF-test", "application/pdf")})
        assert upload.status_code == 200
        monkeypatch.setattr(main, "_shared_sessions", second_worker)
        accounts = client.post("/api/accounts", json={})
        assert accounts.status_code == 200
        assert accounts.json()["spending_breakdown"]["counted"] == 12345
        assert other_login.post("/api/accounts", json={}).status_code == 400
        assert client.post("/api/questions").status_code == 200
        monkeypatch.setattr(main, "_shared_sessions", first_worker)
        assert client.post("/api/report", json={"answers": {}}).status_code == 200
        assert client.post("/api/reset").status_code == 200
        assert client.post("/api/accounts", json={}).status_code == 400


def test_postgres_import_preserves_accounts(local_db, monkeypatch):
    url = os.getenv("RECOIN_TEST_POSTGRES_URL")
    if not url:
        pytest.skip("Для проверки PostgreSQL задайте RECOIN_TEST_POSTGRES_URL")
    import psycopg
    from psycopg import sql
    from psycopg.conninfo import make_conninfo

    user = auth.register("test@example.org", "ExamplePass!1", "Тест")
    token = auth.start_session(user.id)
    auth.set_avatar(user.id, b"test-avatar", "image/png")
    code, _ = auth.create_reset_code(user.email)
    entry = {"id": str(uuid4()), "created": int(time.time() * 1000), "report": {"score": 80}}
    auth.write_analysis_history(user.id, entry, False)

    schema = sql.Identifier("recoin_test_" + uuid4().hex)
    with psycopg.connect(url, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
        try:
            monkeypatch.setenv("RECOIN_DATABASE_URL", make_conninfo(url, options="-c search_path=" + schema.as_string()))
            assert migrate(local_db) == {
                "users": 1, "sessions": 1, "reset_codes": 1,
                "analysis_history": 1, "analysis_history_state": 0,
            }
            auth.init_db()
            assert auth.authenticate(user.email, "ExamplePass!1").id == user.id
            assert auth.user_for_token(token).id == user.id
            assert auth.get_avatar(user.id) == (b"test-avatar", "image/png")
            assert auth.read_analysis_history(user.id)["entries"] == [entry]
            with pytest.raises(ValueError, match="уже содержит данные"):
                migrate(local_db)
            assert auth.register("second@example.org", "OtherPass!2").id > user.id
            auth.reset_password(user.email, code, "ChangedPass!3")
            assert auth.user_for_token(token) is None
            assert auth.authenticate(user.email, "ChangedPass!3").id == user.id
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))
