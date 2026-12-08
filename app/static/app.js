"use strict";

// Значки разделов. Кнопка в боковой панели показывает тот, что соответствует
// открытому разделу.
const ICONS = {
  upload: '<svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h4"/></svg>',
  accounts: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/></svg>',
  dash: '<svg viewBox="0 0 24 24"><path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/></svg>',
  questions: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.6 2.6 0 1 1 3.3 2.5c-.6.2-.8.7-.8 1.3v.4"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></svg>',
  report: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 9 9h-9V3z"/></svg>',
  profile: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
  feedback: '<svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H19v3H6.5A2.5 2.5 0 0 1 4 20.5z"/><path d="M8 7.5h7M8 11h5"/></svg>',
};

const STEPS = [
  { id: "s-upload", slug: "vypiski", icon: "upload", group: 0, title: "Выписки",
    sub: "Загрузите PDF из банка – разберём операции и посчитаем настоящие траты." },
  { id: "s-accounts", slug: "scheta", icon: "accounts", group: 0, title: "Счета",
    sub: "Уточните назначение счетов – от этого зависят итоговые цифры." },
  { id: "s-dash", slug: "traty", icon: "dash", group: 0, title: "Траты",
    sub: "Куда уходили деньги за загруженный период." },
  { id: "s-questions", slug: "voprosy", icon: "questions", group: 1, title: "Вопросы",
    sub: "Несколько вопросов, чтобы разбор был точнее." },
  { id: "s-report", slug: "razbor", icon: "report", group: 1, title: "Разбор",
    sub: "Что получается, что мешает и что с этим делать." },
  { id: "s-profile", slug: "profil", icon: "profile", group: 2, title: "Профиль",
    sub: "Сведения об учётной записи." },
  { id: "s-feedback", slug: "otzyv", icon: "feedback", group: 3, title: "Оставить отзыв",
    sub: "Расскажите, что стоит улучшить, мы читаем всё." },
];

// Группы разделов. Каждой соответствует одна кнопка боковой панели.
const GROUPS = [
  { first: 0, label: "Разбор выписки" },
  { first: 3, label: "Итог" },
];

// Золотая гамма ведущая, остальные оттенки подобраны так, чтобы соседние
// сегменты кольца различались.
const CAT_COLORS = {
  "Продукты": "#d9a336",
  "Кафе и рестораны": "#a86e18",
  "Транспорт": "#edd08a",
  "Жильё и ЖКУ": "#2f7fa8",
  "Развлечения": "#c9873f",
  "Ставки": "#d9584a",
  "Спортзал": "#12a06a",
  "Здоровье": "#7a9e3f",
  "Одежда и красота": "#d98b7a",
  "Связь и интернет": "#8c8a7f",
  "Подписки": "#b8944a",
  "Образование": "#4a9d6b",
  "Услуги": "#a8a396",
  "Переводы": "#d2cec4",
  "Наличные": "#bdb8ab",
  // «Прочее» часто самая крупная статья, поэтому цвет заметный, а не почти белый.
  "Прочее": "#8a8578",
};

// Цвет для категорий, которых нет в списке выше.
const FALLBACK_COLOR = "#8fa0bb";

const state = {
  step: 0,
  reached: 0,
  data: null,
  questions: [],
  answers: {},
  qIndex: 0,
  accountOwner: {},
  historyId: null,
  historySaveFailed: false,
};

const $ = (id) => document.getElementById(id);

function money(value) {
  return new Intl.NumberFormat("ru-RU").format(Math.round(value)) + " ₽";
}

const HTML_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);
}

function catColor(name) {
  return Object.hasOwn(CAT_COLORS, name) ? CAT_COLORS[name] : FALLBACK_COLOR;
}

function plural(n, one, few, many) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

// Изменение к предыдущему месяцу: рост трат тревожен, снижение – хорошо.
function deltaMark(delta) {
  if (delta === null || delta === undefined) return "";
  const rounded = Math.round(delta);
  if (Math.abs(rounded) < 3) return `<span>без изменений</span>`;
  const color = rounded > 0 ? "var(--red)" : "var(--green)";
  return `<span style="color:${color}">${rounded > 0 ? "+" : ""}${rounded}% к прошлому месяцу</span>`;
}

/* ---------- навигация ---------- */

// Последний открытый раздел каждой группы. Кнопка возвращает туда, где
// пользователь остановился, а не в начало группы. Третья группа – отзыв,
// её кнопка стоит отдельно внизу панели.
const lastInGroup = [0, 3, 5, 6];
const PROFILE_STEP = 5;
const FEEDBACK_STEP = 6;
// Разделы вне ленты разбора: попадать в них можно всегда, и они не
// открывают шаги, до которых пользователь ещё не дошёл.
const SIDE_STEPS = new Set([PROFILE_STEP, FEEDBACK_STEP]);

function renderRail() {
  const current = STEPS[state.step];

  $("rail-nav").innerHTML = GROUPS.map((group, index) => {
    const inGroup = current.group === index;
    // На кнопке значок открытого раздела, если группа активна,
    // иначе значок того раздела, где пользователь был в ней последний раз.
    const step = STEPS[inGroup ? state.step : lastInGroup[index]];
    const locked = group.first > state.reached;
    return `
      <button class="rail-btn${inGroup ? " active" : ""}" data-group="${index}"
              title="${inGroup ? step.title : group.label}"
              aria-label="${inGroup ? step.title : group.label}"
              ${locked ? "disabled" : ""}>${ICONS[step.icon]}</button>`;
  }).join("");

  $("rail-nav").querySelectorAll("[data-group]").forEach((btn) => {
    btn.onclick = () => {
      const index = Number(btn.dataset.group);
      if (GROUPS[index].first > state.reached) return;
      go(lastInGroup[index]);
    };
  });

  $("feedback-btn").classList.toggle("active", state.step === FEEDBACK_STEP);
}

function go(index, push = true) {
  state.step = index;
  // Отзыв доступен всегда и не считается пройденным шагом разбора,
  // иначе он открыл бы разделы, до которых пользователь ещё не дошёл.
  if (!SIDE_STEPS.has(index)) {
    state.reached = Math.max(state.reached, index);
  }
  lastInGroup[STEPS[index].group] = index;

  document.querySelectorAll(".screen").forEach((el) => el.classList.remove("on"));
  $(STEPS[index].id).classList.add("on");

  $("page-title").textContent = STEPS[index].title;
  $("page-sub").textContent = STEPS[index].sub;

  renderRail();

  // Каждый переход попадает в историю браузера, поэтому разделы внутри
  // группы листаются его стрелками «назад» и «вперёд».
  if (push) {
    history.pushState({ step: index }, "", `#${STEPS[index].slug}`);
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

window.addEventListener("popstate", (event) => {
  const step = event.state && typeof event.state.step === "number" ? event.state.step : 0;
  if (SIDE_STEPS.has(step) || step <= state.reached) go(step, false);
});

$("feedback-btn").onclick = () => go(FEEDBACK_STEP);

// Кнопки на заглушках пустых разделов ведут к загрузке выписки.
document.querySelectorAll("#dash [data-goto-upload], #report [data-goto-upload]").forEach((btn) => {
  btn.onclick = () => go(0);
});


/* ---------- меню профиля ---------- */

const userBtn = $("user-btn");
const userMenu = $("user-menu");

function closeUserMenu() {
  userMenu.hidden = true;
  userBtn.setAttribute("aria-expanded", "false");
}

userBtn.onclick = (e) => {
  e.stopPropagation();
  const open = userMenu.hidden;
  userMenu.hidden = !open;
  userBtn.setAttribute("aria-expanded", String(open));
};

document.addEventListener("click", () => { if (!userMenu.hidden) closeUserMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeUserMenu(); });

$("logout").onclick = async () => {
  await fetch("/api/auth/logout", { method: "POST" });
  location.href = "/";
};

/* ---------- загрузка ---------- */

const drop = $("drop");
const fileInput = $("file");
let uploadConflicts = [];

["dragenter", "dragover"].forEach((ev) =>
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("hot"); })
);
["dragleave", "drop"].forEach((ev) =>
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("hot"); })
);
drop.addEventListener("drop", (e) => {
  if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
});
fileInput.addEventListener("change", () => {
  if (fileInput.files.length) upload(fileInput.files);
});
$("add-more").onclick = () => fileInput.click();

function renderUploadConflicts() {
  const root = $("upload-conflicts");
  root.replaceChildren();
  for (const conflict of uploadConflicts) {
    const card = document.createElement("section");
    card.className = "card upload-conflict";
    card.innerHTML = `
      <b>Периоды выписок пересекаются</b>
      <p class="muted" data-filenames></p>
      <p class="muted">При замене ранее загруженные выписки будут удалены из текущего расчёта целиком.</p>
      <button class="btn ghost" type="button" data-keep>Оставить загруженные</button>
      <button class="btn" type="button" data-replace>Использовать новую выписку</button>`;
    card.querySelector("[data-filenames]").textContent =
      [conflict.source, ...conflict.previous.map((statement) => statement.source)].join(" · ");
    card.querySelector("[data-keep]").onclick = () => {
      uploadConflicts = uploadConflicts.filter((item) => item !== conflict);
      renderUploadConflicts();
    };
    card.querySelector("[data-replace]").onclick = () => upload([conflict.file], conflict);
    root.append(card);
  }
}

async function upload(files, replacement = null) {
  if (drop.classList.contains("busy")) return;
  files = Array.from(files);
  const form = new FormData();
  for (const f of files) form.append("files", f);
  for (const statement of replacement?.previous || []) form.append("replace", statement.id);

  drop.classList.add("busy");
  fileInput.disabled = true;
  $("swarm-root").setAttribute("data-paused", "");
  $("drop-title").textContent = "Читаю выписку…";
  $("drop-sub").textContent = files.length > 1 ? `${files.length} файла` : files[0].name;
  $("upload-error").innerHTML = "";

  try {
    const res = await fetch("/api/upload", { method: "POST", body: form });
    const body = await res.json();
    if (res.status === 401) { location.href = "/"; return; }
    if (!res.ok) throw new Error(body.detail || "Не удалось разобрать файл");

    if (body.accepted > 0) state.historyId = null;
    state.data = body;
    renderFiles(body);
    renderAccounts(body);
    uploadConflicts = uploadConflicts.filter((item) => item !== replacement);
    uploadConflicts.push(...(body.conflicts || []).map((item) => ({ ...item, file: files[item.index] })));
    renderUploadConflicts();
    $("upload-actions").hidden = false;
    $("drop-title").textContent = "Выписка загружена";
    $("drop-sub").textContent = "можно добавить ещё одну";
  } catch (err) {
    $("upload-error").innerHTML = `<div class="err">${escapeHTML(err.message)}</div>`;
    $("drop-title").textContent = "Перетащите выписку в PDF";
    $("drop-sub").textContent = "или нажмите, чтобы выбрать файл";
  } finally {
    drop.classList.remove("busy");
    $("swarm-root").removeAttribute("data-paused");
    fileInput.disabled = false;
    fileInput.value = "";
  }
}

function reconciliationLabel(totals = {}) {
  const { income, expense } = totals;
  if (income || expense) {
    const differences = [
      expense ? `<span>Расхождение по списаниям</span> ${breakdownMoney(Math.abs(expense))}` : "",
      income ? `<span>Расхождение по поступлениям</span> ${breakdownMoney(Math.abs(income))}` : "",
    ].filter(Boolean);
    return `<div class="file-check file-check-warning">${differences.join(" · ")}</div>`;
  }
  if (income === undefined && expense === undefined) {
    return '<div class="file-check muted">В выписке нет итогов для сверки</div>';
  }
  if (income === undefined || expense === undefined) {
    return '<div class="file-check muted">Сверена часть итогов</div>';
  }
  return '<div class="file-check file-check-ok">Суммы совпали</div>';
}

function renderFiles(data) {
  const rows = data.statements.map((s) => `
    <div class="file">
      <span class="ok">✓</span>
      <div>
        <b>${escapeHTML(s.source)}</b>
        <div class="muted">${escapeHTML(s.bank)}${s.period ? ", " + escapeHTML(s.period) : ""}</div>
        ${reconciliationLabel(s.reconciliation)}
      </div>
      <span class="meta">${Number(s.parsed)} ${plural(s.parsed, "операция", "операции", "операций")}</span>
    </div>`).join("");

  const notes = (data.notes || []).map((n) => `<p class="muted">${escapeHTML(n)}</p>`).join("");
  const problems = (data.problems || []).length
    ? `<div class="err">${data.problems.map(escapeHTML).join("<br>")}</div>` : "";

  $("files").innerHTML = rows + notes + problems;
}

/* ---------- счета ---------- */

function accountExampleDetails(example) {
  const direction = example.amount < 0 ? "Исходящий перевод" : "Входящий перевод";
  const date = [example.date, example.time].filter(Boolean).join(" · ");
  const source = example.card
    ? `<p><span>Карта выписки</span> •••• ${escapeHTML(example.card)}</p>`
    : example.source_account
      ? `<p><span>Договор по выписке</span> •••• ${escapeHTML(example.source_account)}</p>`
      : "";
  return `
    <div class="account-example-transfer">
      <span>${direction}</span>
      <strong class="num">${breakdownMoney(Math.abs(example.amount))}</strong>
    </div>
    <time class="num">${escapeHTML(date)}</time>
    ${source}
    ${example.description ? `<p>${escapeHTML(example.description)}</p>` : ""}`;
}

function accountExample(a) {
  const examples = a.examples || [];
  if (!examples.length) return "";
  return `
    <div class="account-example">
      <div class="account-example-head">
        <strong>Пример для сверки в банке</strong>
        ${examples.length > 1
          ? '<button class="account-example-next" type="button" data-next-example>Другой пример</button>'
          : ""}
      </div>
      <div data-example-details aria-live="polite">${accountExampleDetails(examples[0])}</div>
    </div>`;
}

function accountCard(a) {
  return `
    <div class="acc">
      <div class="who">
        <b>${escapeHTML(a.title)}</b>
        <div class="flow">
          пришло <em>${money(a.incoming)}</em> · ушло <em>${money(a.outgoing)}</em> ·
          ${a.netto < 0 ? "не вернулось" : "сверх ушедшего"} <em>${money(Math.abs(a.netto))}</em>
        </div>
        ${accountExample(a)}
      </div>
      <select data-key="${escapeHTML(a.key)}" class="acc-type">
        <option value="unknown"${a.type === "unknown" ? " selected" : ""}>Выберите назначение</option>
        <option value="savings"${a.type === "savings" ? " selected" : ""}>Накопительный счёт или вклад</option>
        <option value="credit"${a.type === "credit" ? " selected" : ""}>Кредитная карта</option>
        <option value="neutral"${a.type === "neutral" ? " selected" : ""}>Другая моя карта</option>
      </select>
    </div>`;
}

// Счёт, который мы не опознали: спрашиваем «чей он», а не что за тип –
// тип станет ясен только после загрузки его выписки.
function pendingCard(p) {
  const picked = state.accountOwner[p.key];
  const btn = (value, label) =>
    `<button class="choice-btn${picked === value ? " picked" : ""}"
       type="button" aria-pressed="${picked === value}"
       data-key="${escapeHTML(p.key)}" data-choice="${value}">${label}</button>`;
  return `
    <div class="acc">
      <div class="who">
        <b>${escapeHTML(p.title)}</b>
        <div class="flow">пришло <em>${money(p.incoming)}</em> · ушло <em>${money(p.outgoing)}</em></div>
        ${accountExample(p)}
      </div>
      <div class="choice-buttons">
        ${btn("self", "Мой второй счёт")}
        ${btn("other", "Счёт другого человека")}
      </div>
    </div>`;
}

function awaitingCard(a) {
  return `
    <div class="acc awaiting">
      <div class="who">
        <b>${escapeHTML(a.title)}</b>
        <div class="flow">пришло <em>${money(a.incoming)}</em> · ушло <em>${money(a.outgoing)}</em> – ждём выписку по этому счёту</div>
        ${accountExample(a)}
      </div>
      <button class="btn ghost" data-goto-upload>Загрузить выписку</button>
    </div>`;
}

function renderAccountList(id, accounts, renderCard) {
  const list = $(id);
  list.innerHTML = accounts.map(renderCard).join("");
  Array.from(list.children).forEach((card, index) => {
    const next = card.querySelector("[data-next-example]");
    if (!next) return;
    const examples = accounts[index].examples;
    let selected = 0;
    next.onclick = () => {
      selected = (selected + 1) % examples.length;
      card.querySelector("[data-example-details]").innerHTML = accountExampleDetails(examples[selected]);
    };
  });
}

function renderAccounts(data) {
  const accounts = data.accounts || [];
  const pending = data.pending_accounts || [];
  const awaiting = data.awaiting_statements || [];

  $("accounts-title").hidden = !accounts.length;
  renderAccountList("accounts-list", accounts, accountCard);

  $("pending-title").hidden = !pending.length;
  $("pending-hint").hidden = !pending.length;
  renderAccountList("pending-list", pending, pendingCard);

  renderAccountList("awaiting-list", awaiting, awaitingCard);
  $("awaiting-list").querySelectorAll("[data-goto-upload]").forEach((btn) => {
    btn.onclick = () => go(0);
  });

  $("pending-list").querySelectorAll(".choice-btn").forEach((btn) => {
    btn.onclick = () => {
      state.accountOwner[btn.dataset.key] = btn.dataset.choice;
      btn.parentElement.querySelectorAll(".choice-btn").forEach((option) => {
        option.classList.toggle("picked", option === btn);
        option.setAttribute("aria-pressed", String(option === btn));
      });
    };
  });

  $("accounts-empty").hidden = accounts.length + pending.length + awaiting.length > 0;
}

async function saveAccounts() {
  const account_types = {};
  document.querySelectorAll(".acc-type").forEach((el) => {
    if (el.value !== "unknown") account_types[el.dataset.key] = el.value;
  });

  const res = await fetch("/api/accounts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ account_types, account_owner: state.accountOwner }),
  });
  if (res.status === 401) { location.href = "/"; return null; }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.totals) {
    throw new Error(typeof body?.detail === "string" ? body.detail : "Не удалось открыть разбор. Попробуйте ещё раз.");
  }
  state.data = body;
  return state.data;
}

/* ---------- графика ---------- */

const CHART = { w: 660, h: 168, padL: 12, padR: 12, padT: 26, padB: 28 };

// Гладкая кривая по опорным точкам (Catmull-Rom, переведённый в кубические кривые).
function smoothPath(points, tension = 0.32) {
  if (points.length < 2) return "";
  let path = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const c1x = p1[0] + (p2[0] - p0[0]) * tension;
    const c1y = p1[1] + (p2[1] - p0[1]) * tension;
    const c2x = p2[0] - (p3[0] - p1[0]) * tension;
    const c2y = p2[1] - (p3[1] - p1[1]) * tension;
    path += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return path;
}

function chartGeometry(months) {
  const { w, h, padL, padR, padT, padB } = CHART;
  const values = months.map((m) => m.amount);
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;

  const x = (i) => months.length === 1 ? w / 2 : padL + (i * (w - padL - padR)) / (months.length - 1);
  const y = (v) => padT + (1 - (v - min) / span) * (h - padT - padB);
  return { x, y, max, min, points: months.map((m, i) => [x(i), y(m.amount)]) };
}

// Линия трат по месяцам: заливка, средний уровень, точка и подсказка под курсором.
// Разметка размечена классами, а не идентификаторами: тот же график
// рисуется и в окне истории, где на странице оказывается две копии.
let gradientNumber = 0;

function spark(months) {
  if (!months.length) return "";
  const { w, h, padL, padR, padB } = CHART;
  const { x, y, points } = chartGeometry(months);
  const avg = months.reduce((s, m) => s + m.amount, 0) / months.length;
  const fillId = `areaFill-${++gradientNumber}`;

  const line = smoothPath(points);
  const area = `${line} L ${x(months.length - 1).toFixed(1)} ${h - padB} L ${padL} ${h - padB} Z`;

  const guides = months.map((_, i) =>
    `<line class="guide" x1="${x(i).toFixed(1)}" y1="${CHART.padT - 8}" x2="${x(i).toFixed(1)}" y2="${h - padB}"/>`
  ).join("");

  // Подписи только по краям и в середине, иначе на годовом периоде каша.
  // На телефоне средняя подпись налезает на соседние, поэтому остаются края.
  const narrow = window.innerWidth < 560;
  const marks = narrow
    ? new Set([0, months.length - 1])
    : new Set([0, Math.floor((months.length - 1) / 2), months.length - 1]);
  const labels = months.map((m, i) =>
    marks.has(i)
      ? `<text x="${x(i).toFixed(1)}" y="${h - 8}" text-anchor="${months.length === 1 ? "middle" : i === 0 ? "start" : i === months.length - 1 ? "end" : "middle"}">${escapeHTML(m.label.replace(/ \d{4}$/, ""))}</text>`
      : ""
  ).join("");

  return `
    <div class="chart-holder">
      <svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"
           role="img" aria-label="Траты по месяцам">
        <defs>
          <linearGradient id="${fillId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#d9a336" stop-opacity="0.3"/>
            <stop offset="55%" stop-color="#d9a336" stop-opacity="0.12"/>
            <stop offset="100%" stop-color="#d9a336" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        ${guides}
        ${line ? `<path class="band draw" style="fill:url(#${fillId})" d="${area}"/>` : ""}
        <line class="avg" x1="${padL}" y1="${y(avg).toFixed(1)}" x2="${w - padR}" y2="${y(avg).toFixed(1)}"/>
        ${line
          ? `<path class="line draw" d="${line}"/>`
          : `<circle class="hot-dot" cx="${x(0)}" cy="${y(months[0].amount)}" r="5"/>`}
        <g class="spark-cursor"></g>
        ${labels}
      </svg>
      <div class="chart-tip" hidden></div>
    </div>`;
}

// Наведение на график: ближайшая точка подсвечивается, подсказка идёт следом.
function bindChart(months, root = document) {
  const svg = root.querySelector(".spark");
  const holder = root.querySelector(".chart-holder");
  const tip = root.querySelector(".chart-tip");
  const cursor = root.querySelector(".spark-cursor");
  if (!svg || !months.length) return;

  const { x, y } = chartGeometry(months);
  const { w, h } = CHART;

  // Линия рисуется от начала к концу при появлении блока.
  const path = svg.querySelector(".line");
  if (path) path.style.setProperty("--len", Math.ceil(path.getTotalLength()));

  const show = (index) => {
    const px = x(index);
    const py = y(months[index].amount);
    cursor.innerHTML = `
      <circle class="halo" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="13"/>
      <circle class="hot-dot" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="6"/>`;
    tip.hidden = false;
    tip.style.left = `${(px / w) * 100}%`;
    tip.style.top = `${(py / h) * 100}%`;
    tip.innerHTML = `${money(months[index].amount)}<small>${escapeHTML(months[index].label)}</small>`;
  };

  const nearest = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const local = ((clientX - rect.left) / rect.width) * w;
    let best = 0;
    let bestDist = Infinity;
    months.forEach((_, i) => {
      const dist = Math.abs(x(i) - local);
      if (dist < bestDist) { bestDist = dist; best = i; }
    });
    return best;
  };

  holder.addEventListener("mousemove", (e) => show(nearest(e.clientX)));
  holder.addEventListener("touchstart", (e) => show(nearest(e.touches[0].clientX)), { passive: true });
  holder.addEventListener("touchmove", (e) => show(nearest(e.touches[0].clientX)), { passive: true });
  holder.addEventListener("mouseleave", () => {
    tip.hidden = true;
    cursor.innerHTML = "";
  });

  show(months.length - 1);
}

// Кольцо категорий: сегменты появляются по очереди, наведение подсвечивает долю.
function donut(categories) {
  const size = 196, stroke = 26, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const total = categories.reduce((s, x) => s + x.amount, 0) || 1;
  let offset = 0;

  const arcs = categories.map((cat, i) => {
    const len = (cat.amount / total) * c;
    const seg = `<circle class="donut-seg" data-index="${i}"
      cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none"
      stroke="${catColor(cat.name)}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="0 ${c}" stroke-dashoffset="${-offset}"
      transform="rotate(-90 ${size / 2} ${size / 2})"
      style="transition: stroke-dasharray 0.8s cubic-bezier(0.25,0.8,0.3,1) ${(i * 0.06).toFixed(2)}s, filter 0.2s, opacity 0.2s"
      data-len="${Math.max(len - 3, 0).toFixed(2)} ${(c - len + 3).toFixed(2)}"></circle>`;
    offset += len;
    return seg;
  }).join("");

  return `
    <div class="donut-holder">
      <svg class="donut" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"
           role="img" aria-label="Доли категорий трат">
        <circle class="donut-track" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none"
                stroke-width="${stroke}"/>
        ${arcs}
      </svg>
      <div class="donut-center">
        <div class="val num">${money(total)}</div>
        <div class="pct">за период</div>
      </div>
    </div>`;
}

function bindDonut(categories, root = document) {
  const svg = root.querySelector(".donut");
  const center = root.querySelector(".donut-center");
  if (!svg) return;

  const segments = [...svg.querySelectorAll(".donut-seg")];
  const rows = [...root.querySelectorAll(".legend-row")];
  const total = categories.reduce((s, x) => s + x.amount, 0) || 1;

  // Запуск отрисовки после вставки в документ.
  requestAnimationFrame(() => {
    segments.forEach((seg) => { seg.setAttribute("stroke-dasharray", seg.dataset.len); });
  });

  const reset = () => {
    segments.forEach((s) => { s.classList.remove("dim"); s.style.filter = "none"; });
    rows.forEach((r) => r.classList.remove("hot"));
    center.innerHTML = `<div class="val num">${money(total)}</div><div class="pct">за период</div>`;
  };

  const highlight = (index) => {
    const cat = categories[index];
    if (!cat) return;
    segments.forEach((s, i) => {
      s.classList.toggle("dim", i !== index);
      s.style.filter = i === index ? `drop-shadow(0 0 6px ${catColor(cat.name)})` : "none";
    });
    rows.forEach((r, i) => r.classList.toggle("hot", i === index));
    center.innerHTML = `
      <div class="cap">${escapeHTML(cat.name)}</div>
      <div class="val num">${money(cat.amount)}</div>
      <div class="pct num">${Number(cat.share)}%</div>`;
  };

  segments.forEach((seg, i) => {
    seg.addEventListener("mouseenter", () => highlight(i));
  });
  svg.addEventListener("mouseleave", reset);

  rows.forEach((row, i) => {
    row.addEventListener("mouseenter", () => highlight(i));
    row.addEventListener("mouseleave", reset);
  });
}

/* ---------- дашборд ---------- */

const exactMoney = new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", minimumFractionDigits: 0, maximumFractionDigits: 2,
});

function breakdownMoney(kopecks) {
  return exactMoney.format(kopecks / 100);
}

function spendingGroupCard(group) {
  const card = document.createElement("details");
  card.className = "spending-group";
  card.innerHTML = `
    <summary>
      <span class="spending-group-copy">
        <strong class="spending-group-title"><span data-person hidden>Получатель</span> <span data-title></span></strong>
        <small data-count></small>
      </span>
      <b class="spending-value num"></b>
      <span class="spending-chevron" aria-hidden="true"></span>
    </summary>
    <div class="spending-group-body">
      <p class="spending-reason"></p>
      <dl class="spending-totals">
        <div data-debits><dt>Списано</dt><dd class="num"></dd></div>
        <div data-credits><dt>Зачислено</dt><dd class="num"></dd></div>
        <div><dt>Вошло в итог</dt><dd class="num"></dd></div>
      </dl>
      <ul class="spending-operations"></ul>
      <button class="btn ghost spending-more" type="button" hidden>Показать ещё операции</button>
    </div>`;
  card.querySelector("[data-person]").hidden = group.kind !== "person" || !group.title.startsWith("•••• ");
  card.querySelector("[data-title]").textContent = group.title;
  const count = group.operations.length;
  card.querySelector("[data-count]").textContent =
    `${count} ${plural(count, "операция", "операции", "операций")}`;
  const value = card.querySelector(".spending-value");
  value.textContent = breakdownMoney(group.counted || group.debited);
  value.classList.toggle("spending-credit", group.counted < 0);
  card.querySelector(".spending-reason").textContent = group.reason;

  const list = card.querySelector("ul");
  const more = card.querySelector("button");
  let offset = 0;
  function appendOperations() {
    const page = group.operations.slice(offset, offset + 30);
    const fragment = document.createDocumentFragment();
    for (const operation of page) {
      const row = document.createElement("li");
      row.innerHTML = `
        <div class="spending-operation-copy">
          <small class="spending-pair" hidden><span>Пара</span> <span></span></small>
          <b></b><small data-date></small><small data-source></small>
        </div>
        <span class="spending-value num"></span>`;
      row.querySelector("b").textContent = operation.description || "Операция без описания";
      row.querySelector("[data-date]").textContent = operation.date;
      row.querySelector("[data-source]").textContent = operation.source;
      if (operation.pair) {
        const pair = row.querySelector(".spending-pair");
        pair.lastElementChild.textContent = operation.pair;
        pair.hidden = false;
      }
      const amount = row.querySelector(".spending-value");
      amount.textContent = (operation.amount > 0 ? "+" : "") + breakdownMoney(operation.amount);
      amount.classList.toggle("spending-credit", operation.amount > 0);
      fragment.append(row);
    }
    list.append(fragment);
    offset += page.length;
    more.hidden = offset >= count;
  }

  card.addEventListener("toggle", () => {
    if (!card.open || offset || !count) return;
    const credits = group.operations.reduce((sum, operation) => sum + Math.max(0, operation.amount), 0);
    card.querySelector("[data-debits]").hidden = group.debited === 0;
    card.querySelector("[data-credits]").hidden = credits === 0;
    card.querySelectorAll("dd").forEach((item, index) => {
      item.textContent = breakdownMoney([group.debited, credits, group.counted][index]);
    });
    appendOperations();
  });
  more.addEventListener("click", appendOperations);
  return card;
}

function spendingCategory(title, groups, open) {
  const category = document.createElement("details");
  category.className = "spending-category";
  category.innerHTML = `
    <summary>
      <span class="spending-category-title"></span>
      <span class="spending-category-count num"></span>
      <span class="spending-chevron" aria-hidden="true"></span>
    </summary>
    <div class="spending-category-list"></div>
    <button class="btn ghost spending-more" type="button" hidden>Показать ещё группы</button>`;
  category.querySelector(".spending-category-title").textContent = title;
  const count = groups.length;
  category.querySelector(".spending-category-count").textContent =
    `${count} ${plural(count, "группа", "группы", "групп")}`;
  const list = category.querySelector(".spending-category-list");
  const more = category.querySelector("button");
  let offset = 0;
  function appendGroups(moveFocus = false) {
    const cards = groups.slice(offset, offset + 6).map(spendingGroupCard);
    list.append(...cards);
    offset += cards.length;
    more.hidden = offset >= count;
    if (moveFocus) cards[0]?.querySelector("summary").focus();
  }
  category.addEventListener("toggle", () => {
    if (category.open && offset === 0) appendGroups();
  });
  more.addEventListener("click", () => appendGroups(true));
  category.open = open;
  return category;
}

function bindSpendingBreakdown(panel, breakdown) {
  const content = panel.querySelector("[data-spending-groups]");
  panel.addEventListener("toggle", () => {
    if (!panel.open || content.hasChildNodes()) return;
    if (!breakdown.groups.length) {
      content.textContent = "За этот период списаний нет.";
      return;
    }

    const counted = breakdown.groups.filter((group) => group.counted !== 0);
    const excluded = breakdown.groups.filter((group) => group.counted === 0);
    const coreOrder = { purchase: 0, refund: 1 };
    counted.sort((a, b) =>
      (coreOrder[a.kind] ?? 2) - (coreOrder[b.kind] ?? 2) ||
      Math.abs(b.counted) - Math.abs(a.counted));
    excluded.sort((a, b) => b.debited - a.debited);

    if (counted.length) content.append(spendingCategory("Учтено в расчёте", counted, true));
    if (excluded.length) content.append(spendingCategory("Исключено из расчёта", excluded, !counted.length));
  });
}

function renderDash(d, root = $("dash")) {
  // Тот же разбор рисуется и в окне истории, поэтому все обращения
  // идут внутри переданного блока, а не по странице целиком.
  const live = root === $("dash");
  const t = d.totals;
  const breakdown = d.spending_breakdown;
  const debit = breakdown ? breakdownMoney(breakdown.debited) : money(t.gross_expense);
  const counted = breakdown ? breakdownMoney(breakdown.counted) : money(t.net_expense);
  const saved = breakdown
    ? breakdownMoney(breakdown.debited - breakdown.counted)
    : money(t.gross_expense - t.net_expense);
  const months = d.months_detail || [];
  const monthMax = Math.max(...months.map((m) => m.amount), 1);

  const extras = [
    `<div><span>${t.refunded > 0 ? "Покупки до возвратов" : "Из них покупки"}</span><b class="num">${money(t.living_expense)}</b></div>`,
    `<div><span>Покупок в месяц</span><b class="num">${money(t.per_month)}</b></div>`,
  ];
  if (t.refunded > 0) extras.push(`<div><span>Возвраты покупок</span><b class="num">${breakdownMoney(t.refunded)}</b></div>`);
  if (t.saved_to_savings > 0) extras.push(`<div><span>Отложено на вклады</span><b class="num" style="color:var(--green)">${money(t.saved_to_savings)}</b></div>`);
  if (t.debt_increased > 0) extras.push(`<div><span>Долг вырос на</span><b class="num" style="color:var(--red)">${money(t.debt_increased)}</b></div>`);
  if (t.debt_repaid > 0) extras.push(`<div><span>Погашено долга</span><b class="num">${money(t.debt_repaid)}</b></div>`);
  if (t.lent_not_returned > 0) extras.push(`<div><span>Одолжено и не вернулось</span><b class="num">${money(t.lent_not_returned)}</b></div>`);

  // Пока загружена одна выписка, часть картины скрыта – предлагаем догрузить.
  const promo = live && d.statements.length === 1 ? `
    <div class="promo">
      <h3>Видно не всё</h3>
      <p>Покупки, оплаченные с других карт, в эту выписку не попадают. Добавьте выписки
         по остальным счетам – переводы между ними схлопнутся сами.</p>
      <div class="promo-actions">
        <button class="btn" onclick="go(0)">Добавить выписку</button>
        <button class="btn quiet" data-single>У меня одна карта</button>
      </div>
      <p class="promo-answer" data-single-answer hidden>Тогда картина полная,
         добавлять нечего. Если позже появится вторая карта или накопительный счёт,
         загрузите выписку по нему, и переводы между счетами перестанут выглядеть тратами.</p>
    </div>` : "";

  root.innerHTML = `
    <div class="verdict">
      <div>
        <p class="lead">${breakdown ? "Списания по выпискам" : "Банк насчитал расходов"}</p>
        <div class="struck num">${debit}</div>
        <div class="real num">${counted}<small>Учтено в тратах</small></div>
        <p class="why"><span>Исключено из трат</span> <b class="num">${saved}</b></p>
      </div>
      <aside>${extras.join("")}</aside>
    </div>
    ${breakdown?.groups ? `
      <details class="card spending-breakdown" data-spending-breakdown>
        <summary>
          <span class="spending-heading">Проверить расчёт</span>
          <span class="spending-chevron" aria-hidden="true"></span>
        </summary>
        <div class="spending-breakdown-body">
          <dl class="spending-ledger">
            <div><dt>Списания по выпискам</dt><dd class="num">${debit}</dd></div>
            <div><dt>Исключено из трат</dt><dd class="num">${saved}</dd></div>
            <div class="spending-ledger-total"><dt>Учтено в тратах</dt><dd class="num">${counted}</dd></div>
          </dl>
          <div data-spending-groups></div>
        </div>
      </details>` : ""}

    <div class="grid three" style="margin-bottom:14px">
      <div class="card stat"><b class="num">${money(t.average_check)}</b><span>средний чек</span></div>
      <div class="card stat"><b class="num">${Number(t.operations)}</b><span>операций разобрано</span></div>
      <div class="card stat sand explain" data-optional tabindex="0" role="button" aria-expanded="false">
        <b class="num">${Number(t.optional_share)}%</b>
        <span>необязательные траты</span>
        <div class="explain-body"><span>Сюда попадают кафе и доставка, развлечения,
          ставки, подписки, одежда и красота. Это статьи, которые сокращаются без
          ущерба для нужного. Продукты, транспорт, жильё, здоровье и связь
          в расчёт не входят.</span></div>
      </div>
    </div>

    <div class="grid two">
      <div class="card">
        <h3>Траты по месяцам</h3>
        <p class="sub">${money(t.per_month)} в среднем · пунктир – средний уровень</p>
        ${spark(months)}
      </div>

      <div class="card">
        <h3>Куда уходят деньги</h3>
        <p class="sub">${d.categories.length} ${plural(d.categories.length, "категория", "категории", "категорий")} трат</p>
        <div class="donut-wrap">
          ${donut(d.categories.slice(0, 8))}
          <div class="legend">
            ${d.categories.slice(0, 8).map((c, i) => `
              <div class="legend-row" style="animation-delay:${(i * 0.05).toFixed(2)}s">
                <i style="background:${catColor(c.name)}"></i>
                <span class="nm">${escapeHTML(c.name)}</span>
                <span class="amt num">${money(c.amount)}</span>
                <span class="pct num">${Number(c.share)}%</span>
              </div>`).join("")}
          </div>
        </div>
      </div>
    </div>

    <div class="grid two" style="margin-top:14px">
      <div class="card">
        <h3>Где вы оставляете больше всего</h3>
        <p class="sub">по сумме за период</p>
        <div class="rows">
          ${d.merchants.slice(0, 8).map((m) => `
            <div class="row">
              <div class="t"><b>${escapeHTML(m.name)}</b><span>${escapeHTML(m.category)} · ${Number(m.count)} ${plural(m.count, "раз", "раза", "раз")}</span></div>
              <div class="v num">${money(m.amount)}</div>
            </div>`).join("")}
        </div>
      </div>

      <div>
        <div class="card">
          <h3>${d.regulars.length ? "Регулярные списания" : "Крупные покупки"}</h3>
          <p class="sub">${d.regulars.length ? "повторяются с одинаковой суммой" : "самые дорогие за период"}</p>
          <div class="rows">
            ${(d.regulars.length ? d.regulars : d.biggest).slice(0, 6).map((r) => `
              <div class="row">
                <div class="t"><b>${escapeHTML(r.name)}</b><span>${escapeHTML(r.category)}${r.count ? ` · ${Number(r.count)} ${plural(r.count, "раз", "раза", "раз")}` : ` · ${escapeHTML(r.date)}`}</span></div>
                <div class="v num">${money(r.per_year || r.amount)}${r.per_year ? "<span>в год</span>" : ""}</div>
              </div>`).join("")}
          </div>
        </div>
        ${promo ? `<div style="margin-top:14px">${promo}</div>` : ""}
      </div>
    </div>

    <div class="card" style="margin-top:14px">
      <h3>Каждый месяц</h3>
      <p class="sub">сколько потрачено и на что уходило больше всего</p>
      <div class="rows months">
        ${months.map((m, i) => `
          <div class="row month-row">
            <div class="t"><b>${escapeHTML(m.label)}</b><span>${Number(m.count)} ${plural(m.count, "операция", "операции", "операций")} · чаще всего ${escapeHTML(m.top_category.toLowerCase())}</span></div>
            <div class="mbar-cell">
              <div class="mbar"><i data-width="${Math.max(2, (m.amount / monthMax) * 100).toFixed(1)}"
                   style="transition-delay:${(i * 0.045).toFixed(2)}s"></i></div>
            </div>
            <div class="v num">${money(m.amount)}${deltaMark(m.delta)}</div>
          </div>`).join("")}
      </div>
    </div>`;

  const spendingPanel = root.querySelector("[data-spending-breakdown]");
  if (spendingPanel) bindSpendingBreakdown(spendingPanel, breakdown);

  // Пояснение к необязательным тратам раскрывается по нажатию.
  const optional = root.querySelector("[data-optional]");
  if (optional) {
    const toggle = () => {
      const open = optional.classList.toggle("open");
      optional.setAttribute("aria-expanded", String(open));
    };
    optional.onclick = toggle;
    optional.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
    };
  }

  const singleCard = root.querySelector("[data-single]");
  if (singleCard) {
    singleCard.onclick = () => {
      root.querySelector("[data-single-answer]").hidden = false;
      singleCard.disabled = true;
    };
  }

  // Оживляем то, что нельзя описать одной разметкой: график, кольцо и полосы.
  bindChart(months, root);
  bindDonut(d.categories.slice(0, 8), root);
  requestAnimationFrame(() => {
    root.querySelectorAll(".mbar i[data-width]").forEach((bar) => {
      bar.style.width = `${bar.dataset.width}%`;
    });
  });
}

/* ---------- вопросы ---------- */

async function loadQuestions() {
  $("quiz").innerHTML = `<div class="loading"><span class="spinner"></span>Смотрю на ваши траты и собираю вопросы…</div>`;
  const res = await fetch("/api/questions", { method: "POST" });
  if (res.status === 401) { location.href = "/"; return; }
  const body = await res.json();
  state.questions = body.questions || [];
  state.qIndex = 0;
  renderQuestion();
}

function renderQuestion() {
  const q = state.questions[state.qIndex];
  if (!q) return submitAnswers();

  const picked = state.answers[q.id];
  $("quiz").innerHTML = `
    <p class="q-count">Вопрос ${state.qIndex + 1} из ${state.questions.length}</p>
    <h2 class="q-text">${escapeHTML(q.text)}</h2>
    <p class="q-hint">${escapeHTML(q.hint)}</p>
    <div class="opts">
      ${(q.options || []).map((o) => `
        <button class="opt${picked === o ? " picked" : ""}" data-value="${escapeHTML(o)}">${escapeHTML(o)}</button>`).join("")}
    </div>
    <textarea id="free" placeholder="Можно ответить своими словами">${picked && !(q.options || []).includes(picked) ? escapeHTML(picked) : ""}</textarea>
    <div class="actions">
      <button class="btn" id="q-next">${state.qIndex === state.questions.length - 1 ? "Получить разбор" : "Дальше"}</button>
      ${state.qIndex > 0 ? '<button class="btn ghost" id="q-back">Назад</button>' : ""}
      <button class="btn ghost" id="q-skip">Пропустить</button>
    </div>`;

  $("quiz").querySelectorAll(".opt").forEach((el) => {
    el.onclick = () => {
      state.answers[q.id] = el.dataset.value;
      $("quiz").querySelectorAll(".opt").forEach((o) => o.classList.remove("picked"));
      el.classList.add("picked");
      $("free").value = "";
    };
  });

  $("q-next").onclick = () => {
    const free = $("free").value.trim();
    if (free) state.answers[q.id] = free;
    next();
  };
  $("q-skip").onclick = next;
  if ($("q-back")) $("q-back").onclick = () => { state.qIndex--; renderQuestion(); };
}

function next() {
  state.qIndex++;
  if (state.qIndex >= state.questions.length) submitAnswers();
  else renderQuestion();
}

async function submitAnswers() {
  const historyId = state.historyId;
  go(4);
  $("report").innerHTML = `<div class="card"><div class="loading"><span class="spinner"></span>Подвожу итог…</div></div>`;
  const res = await fetch("/api/report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers: state.answers }),
  });
  if (res.status === 401) { location.href = "/"; return; }
  const built = await res.json();
  if (!res.ok) {
    if (state.historyId === historyId) {
      $("report").innerHTML = `<div class="err">${escapeHTML(built.detail || "Не удалось собрать разбор.")}</div>`;
    }
    return;
  }
  const current = state.historyId === historyId;
  rememberReport(built, historyId);
  if (!current) return;
  renderReport(built);
}

/* ---------- отчёт ---------- */

function ring(score) {
  score = Math.max(0, Math.min(100, Number(score) || 0));
  const size = 126, stroke = 11, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const filled = (score / 100) * c;
  const color = score >= 70 ? "#12a06a" : score >= 45 ? "#e8b04b" : "#d9584a";
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img"
      aria-label="Оценка ${score} из 100">
    <circle class="ring-track" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="${stroke}"/>
    <circle class="ring-fill" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none"
      stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="0 ${c}" data-fill="${filled.toFixed(2)} ${(c - filled).toFixed(2)}"
      transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="${size / 2}" y="${size / 2 + 3}" text-anchor="middle" font-size="30" font-weight="500" class="num ring-score">${score}</text>
    <text x="${size / 2}" y="${size / 2 + 21}" text-anchor="middle" font-size="11" class="ring-cap">из 100</text>
  </svg>`;
}

function renderReport(r, root = $("report")) {
  const total = (r.advice || []).reduce((s, a) => s + (a.saving_per_year || 0), 0);
  root.innerHTML = `
    <div class="score-head">
      ${ring(r.score)}
      <div class="txt">
        <h2>Как вы обращаетесь с деньгами</h2>
        <p>${escapeHTML(r.score_reason)}</p>
      </div>
    </div>

    <div class="lists">
      <div class="card">
        <h3>Что получается</h3>
        <p class="sub">сильные стороны</p>
        <ul class="good">${(r.strengths || []).map((s) => `<li>${escapeHTML(s)}</li>`).join("")}</ul>
      </div>
      <div class="card">
        <h3>Что мешает</h3>
        <p class="sub">на что стоит посмотреть</p>
        <ul class="bad">${(r.problems || []).map((s) => `<li>${escapeHTML(s)}</li>`).join("")}</ul>
      </div>
    </div>

    <div class="section-title">${total > 0 ? `Что сделать, чтобы сэкономить до ${money(total)} в год` : "Что сделать"}</div>
    ${(r.advice || []).map((a, i) => `
      <div class="tip" style="animation-delay:${(0.1 + i * 0.06).toFixed(2)}s">
        <div>
          <h4>${escapeHTML(a.title)}</h4>
          <p>${escapeHTML(a.text)}</p>
        </div>
        ${a.saving_per_year > 0 ? `<div class="save"><b class="num">${money(a.saving_per_year)}</b><span>в год</span></div>` : ""}
      </div>`).join("")}

    ${r.offline ? `<div class="card note" style="margin-top:14px">Разбор собран по правилам без обращения к модели –
      она сейчас недоступна. Цифры точные, формулировки проще обычного.</div>` : ""}`;

  // Кольцо оценки заполняется после вставки в документ.
  requestAnimationFrame(() => {
    const fill = root.querySelector(".ring-fill");
    if (fill) fill.setAttribute("stroke-dasharray", fill.dataset.fill);
  });
}

/* ---------- запуск ---------- */

$("go-accounts").onclick = () => go(1);
$("back-upload").onclick = () => go(0);
$("back-accounts").onclick = () => go(1);
$("back-dash").onclick = () => go(2);

$("go-dash").onclick = async () => {
  const button = $("go-dash");
  const error = $("accounts-error");
  button.disabled = true;
  button.textContent = "Считаю…";
  error.hidden = true;
  try {
    const data = await saveAccounts();
    if (!data) return;
    renderDash(data);
    go(2);
    rememberDash(data);
  } catch (err) {
    error.textContent = err.message || "Не удалось открыть разбор. Попробуйте ещё раз.";
    error.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = "Показать разбор";
  }
};

$("go-questions").onclick = () => { go(3); loadQuestions(); };

$("start-over").onclick = async () => {
  await historyRequests;
  await fetch("/api/reset", { method: "POST" });
  location.reload();
};

/* ---------- профиль ---------- */

// Картинка профиля показывается и в верхней панели, и в самом разделе.
function paintProfile(data) {
  $("profile-name").textContent = data.name;
  $("profile-email").textContent = data.email;
  $("profile-registered").textContent = data.registered || "неизвестна";

  const holder = $("profile-avatar");
  const topAvatar = document.querySelector(".user .avatar");

  if (/^\/avatar\/\d+\?v=\d+$/.test(data.avatar)) {
    const image = document.createElement("img");
    image.alt = "";
    image.src = data.avatar;
    holder.replaceChildren(image);
    topAvatar.replaceChildren(image.cloneNode());
    $("avatar-remove").hidden = false;
  } else {
    const initials = document.createElement("span");
    initials.textContent = data.initials;
    holder.replaceChildren(initials);
    topAvatar.textContent = data.initials;
    $("avatar-remove").hidden = true;
  }
}

async function loadProfile() {
  const res = await fetch("/api/profile");
  if (res.status === 401) { location.href = "/"; return; }
  paintProfile(await res.json());
  renderHistory();
  void syncHistory();
}

$("open-profile").onclick = () => {
  closeUserMenu();
  go(PROFILE_STEP);
  loadProfile();
};

$("profile-password").onclick = () => $("change-password").click();

$("avatar-input").addEventListener("change", async () => {
  const file = $("avatar-input").files[0];
  if (!file) return;

  const errorBox = $("avatar-error");
  errorBox.innerHTML = "";

  const form = new FormData();
  form.append("image", file);

  try {
    const res = await fetch("/api/profile/avatar", { method: "POST", body: form });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Не получилось загрузить.");
    paintProfile(body);
  } catch (err) {
    errorBox.innerHTML = `<div class="err">${escapeHTML(err.message)}</div>`;
  } finally {
    $("avatar-input").value = "";
  }
});

$("avatar-remove").onclick = async () => {
  const res = await fetch("/api/profile/avatar", { method: "DELETE" });
  if (res.ok) paintProfile(await res.json());
};

// Картинка нужна сразу: она стоит в верхней панели на каждом экране.
loadProfile();

/* ---------- история разборов ---------- */

// Локальные карточки остаются доступны, пока идёт синхронизация аккаунта.
let syncedHistory = new Map();
const pendingHistory = new Map();
let historyClearedAt = 0;
let historyRequests = Promise.resolve();
let historyRefresh = null;

// Лицевая сторона карточки: основной цвет, светлый край и полоса.
const HISTORY_SKINS = [
  ["#4a5a38", "#8f9a6a", "#2b3522"],
  ["#8a6a3c", "#c9a36a", "#4a381f"],
  ["#2f5f63", "#79a7a4", "#1c393c"],
  ["#9a5c46", "#d19a7e", "#53301f"],
  ["#36567f", "#7f9fc4", "#1f3049"],
  ["#6f6a4a", "#b3ab84", "#3a3826"],
];

function historyEmail() {
  return ($("profile-email").textContent || "").trim().toLowerCase();
}

function legacyHistoryKey() {
  return `recoin-history:${historyEmail()}`;
}

function historyPrefix() {
  return `recoin-history-entry:${encodeURIComponent(historyEmail())}:`;
}

function historyEntryKeys() {
  const prefix = historyPrefix();
  return Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
    .filter((key) => key?.startsWith(prefix));
}

function parseHistoryValue(key) {
  try { return JSON.parse(localStorage.getItem(key)); }
  catch { return null; }
}

function readLocalHistory() {
  try {
    const legacy = parseHistoryValue(legacyHistoryKey());
    const entries = new Map();
    for (const entry of [...(Array.isArray(legacy) ? legacy : []), ...historyEntryKeys().map(parseHistoryValue)]) {
      if (entry?.id && entry.dash) entries.set(entry.id, entry);
    }
    return [...entries.values()];
  } catch {
    return [];
  }
}

function readHistory() {
  const entries = new Map(syncedHistory);
  for (const entry of [...readLocalHistory(), ...pendingHistory.values()]) {
    if (entry.created <= historyClearedAt) continue;
    if (!entries.get(entry.id)?.report) entries.set(entry.id, entry);
  }
  return [...entries.values()].filter((entry) => entry.created > historyClearedAt)
    .sort((a, b) => (b.reviewedAt ?? b.created) - (a.reviewedAt ?? a.created));
}

function queueHistory(request) {
  const result = historyRequests.then(request);
  historyRequests = result.catch(() => {});
  return result;
}

function historySnapshot(entry) {
  const { id, created, reviewedAt, when, period, spent, operations, report, dash } = entry;
  return {
    id, created, reviewedAt, when, period, spent, operations, report,
    dash: {
      totals: dash.totals,
      statements: (dash.statements || []).map(({ period }) => ({ period })),
      categories: dash.categories,
      months_detail: dash.months_detail,
      merchants: dash.merchants,
      biggest: dash.biggest,
      regulars: dash.regulars,
      spending_breakdown: dash.spending_breakdown
        ? { debited: dash.spending_breakdown.debited, counted: dash.spending_breakdown.counted }
        : undefined,
    },
  };
}

async function saveHistoryOnServer(entry, imported = false) {
  const response = await fetch(imported ? "/api/history?imported=true" : "/api/history", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(historySnapshot(entry)),
  });
  if (!response.ok) throw new Error("History upload failed");
  const { entry: saved, cleared_at } = await response.json();
  historyClearedAt = Math.max(historyClearedAt, cleared_at);
  if (saved) syncedHistory.set(saved.id, saved);
  if (pendingHistory.get(entry.id) === entry) pendingHistory.delete(entry.id);
}

function syncHistory() {
  if (historyRefresh) return historyRefresh;
  historyRefresh = queueHistory(async () => {
    try {
      const response = await fetch("/api/history", { cache: "no-store" });
      if (!response.ok) throw new Error("History download failed");
      const { entries, cleared_at } = await response.json();
      syncedHistory = new Map(entries.map((entry) => [entry.id, entry]));
      historyClearedAt = cleared_at;
      // Уже сохранённые версии не отправляются повторно. Старые карточки
      // становятся доступны и на других устройствах после первого открытия.
      let failed = false;
      for (const entry of readHistory()) {
        const remote = syncedHistory.get(entry.id);
        if (remote && (remote.report || !entry.report)) continue;
        try { await saveHistoryOnServer(entry, true); }
        catch { failed = true; }
      }
      state.historySaveFailed = failed;
    } catch {
      state.historySaveFailed = true;
    } finally {
      historyRefresh = null;
      renderHistory();
    }
  });
  return historyRefresh;
}

function writeHistoryEntry(entry) {
  pendingHistory.set(entry.id, entry);
  try {
    localStorage.setItem(historyPrefix() + entry.id, JSON.stringify(entry));
  } catch { /* Сохранение на сервере доступно без локального хранилища. */ }
  return queueHistory(async () => {
    try {
      await saveHistoryOnServer(entry);
      state.historySaveFailed = false;
    } catch {
      state.historySaveFailed = true;
    }
    renderHistory();
  });
}

function periodLabel(d) {
  const months = d.months_detail || [];
  if (!months.length) return "Период не определён";
  return months.length === 1
    ? months[0].label
    : `${months[0].label} – ${months[months.length - 1].label}`;
}

function newHistoryEntry() {
  const now = new Date();
  return {
    id: crypto.randomUUID(),
    created: Math.max(now.getTime(), historyClearedAt + 1),
    when: now.toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "medium" }),
    report: null,
  };
}

function rememberDash(d) {
  if (!d) return;
  const current = readHistory().find((entry) => entry.id === state.historyId);
  const entry = current && !current.report ? current : newHistoryEntry();
  entry.period = periodLabel(d);
  entry.spent = d.totals.net_expense;
  entry.operations = d.totals.operations;
  entry.dash = historySnapshot({ dash: d }).dash;

  state.historyId = entry.id;
  void writeHistoryEntry(entry);
  renderHistory();
}

function rememberReport(report, id) {
  if (!id) return;
  const current = readHistory().find((entry) => entry.id === id);
  if (!current) return;
  const entry = {
    ...current,
    ...(current.report ? newHistoryEntry() : {}),
    reviewedAt: Date.now(),
    report,
  };
  if (state.historyId === id) state.historyId = entry.id;
  void writeHistoryEntry(entry);
  renderHistory();
}

function historyScore(entry) {
  const score = entry.report?.score;
  return Number.isFinite(score) && score >= 0 && score <= 100 ? score : null;
}

function historyCardPeriod(entry) {
  const dates = [];
  for (const statement of entry.dash.statements || []) {
    for (const match of (statement.period || "").matchAll(/(\d{2})\.(\d{2})\.(\d{4})/g)) {
      dates.push({ label: match[0], key: match[3] + match[2] + match[1] });
    }
  }
  dates.sort((a, b) => a.key.localeCompare(b.key));
  if (dates.length) {
    const first = dates[0].label, last = dates.at(-1).label;
    return first === last ? first : `${first} – ${last}`;
  }
  const months = (entry.dash.months_detail || []).map((month) => month.key)
    .filter((month) => /^\d{4}-\d{2}$/.test(month)).sort();
  if (months.length) {
    const format = (key) => `${key.slice(5)}/${key.slice(0, 4)}`;
    const first = format(months[0]), last = format(months.at(-1));
    return first === last ? first : `${first} – ${last}`;
  }
  return entry.period;
}

function historyCard(entry, index) {
  const [main, light, band] = HISTORY_SKINS[index % HISTORY_SKINS.length];
  const score = historyScore(entry);
  const timestamp = entry.reviewedAt ?? entry.created;
  const date = Number.isFinite(timestamp)
    ? new Date(timestamp).toLocaleDateString("ru-RU")
    : entry.when;
  const time = Number.isFinite(timestamp)
    ? new Date(timestamp).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "";
  return `
    <button class="hist-card" type="button" data-id="${escapeHTML(entry.id)}" aria-haspopup="dialog"
            style="--c-main:${main};--c-light:${light};--c-band:${band}">
      <span class="hist-chip" aria-hidden="true"></span>
      <span class="hist-period">
        <small>Период</small>
        <b>${escapeHTML(historyCardPeriod(entry))}</b>
      </span>
      <span class="hist-card-foot">
        <span class="hist-date">
          <small>Дата</small>
          <span class="hist-date-value"><b class="num">${escapeHTML(date)}</b>${time ? ` <span class="hist-time num">${time}</span>` : ""}</span>
        </span>
        <span class="hist-score">
          <small>Рейтинг</small>
          ${score === null ? "<b>Нет оценки</b>" : `<span class="hist-score-value"><b class="num">${score}</b><span class="hist-scale"> / 100</span></span>`}
        </span>
      </span>
    </button>`;
}

function renderHistory() {
  const deck = $("history-deck");
  if (!deck) return;
  const list = readHistory();
  const scores = list.map(historyScore).filter((score) => score !== null);
  const average = scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;
  $("profile-rating-score").textContent = average === null
    ? "Пока нет оценок"
    : average.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
  $("profile-rating-scale").hidden = average === null;

  $("history-error").hidden = !state.historySaveFailed;
  $("history-empty").hidden = list.length > 0;
  $("history-clear").hidden = list.length === 0;
  deck.innerHTML = list.map(historyCard).join("");

  deck.querySelectorAll(".hist-card").forEach((card, index) => {
    card.onclick = () => openHistory(list[index], card);
  });
}

/* Окно разбора из истории: две страницы – «Траты» и «Разбор». */

const histModal = $("hist-modal");
let histPage = 0;
let histSource = null;

function setHistPage(index, animate = true) {
  histPage = Math.max(0, Math.min(1, index));
  const track = $("hist-track");
  track.style.transition = animate ? "" : "none";
  track.style.transform = `translateX(-${histPage * 50}%)`;
  if (!animate) requestAnimationFrame(() => { track.style.transition = ""; });

  histModal.querySelectorAll(".hist-tab").forEach((tab, i) => {
    tab.classList.toggle("on", i === histPage);
    tab.setAttribute("aria-selected", String(i === histPage));
  });
  $("hist-prev").disabled = histPage === 0;
  $("hist-next").disabled = histPage === 1;
}

// Карточка разворачивается в окно: окно начинает с размеров и места
// карточки и за один переход занимает своё положение.
function growFrom(card) {
  const sheet = $("hist-sheet");
  const from = card.getBoundingClientRect();
  const to = sheet.getBoundingClientRect();

  sheet.style.transition = "none";
  sheet.style.transformOrigin = "top left";
  sheet.style.transform =
    `translate(${from.left - to.left}px, ${from.top - to.top}px)` +
    ` scale(${(from.width / to.width).toFixed(4)}, ${(from.height / to.height).toFixed(4)})`;
  sheet.style.opacity = "0.5";

  requestAnimationFrame(() => {
    sheet.style.transition = "transform 0.42s cubic-bezier(0.2, 0.85, 0.3, 1), opacity 0.28s ease-out";
    sheet.style.transform = "none";
    sheet.style.opacity = "1";
  });
}

function openHistory(entry, card) {
  if (!entry) return;
  histSource = card || null;

  $("hist-title").textContent = entry.period;
  const when = entry.reviewedAt
    ? new Date(entry.reviewedAt).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "medium" })
    : entry.when;
  $("hist-when").textContent = `разбор от ${when}`;

  renderDash(entry.dash, $("hist-dash"));
  if (entry.report) {
    renderReport(entry.report, $("hist-report"));
  } else {
    $("hist-report").innerHTML = `
      <div class="card empty">
        <h2>Разбор не собран</h2>
        <p>По этой выписке вопросы остались без ответов, поэтому итог не сохранился.
           Загрузите выписку заново и пройдите разбор до конца.</p>
      </div>`;
  }

  histModal.hidden = false;
  document.body.classList.add("locked");
  setHistPage(0, false);
  $("hist-close").focus({ preventScroll: true });
  if (card && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) growFrom(card);
}

function closeHistory() {
  const sheet = $("hist-sheet");
  if (histSource && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const from = histSource.getBoundingClientRect();
    const to = sheet.getBoundingClientRect();
    sheet.style.transition = "transform 0.3s ease-in, opacity 0.3s ease-in";
    sheet.style.transform =
      `translate(${from.left - to.left}px, ${from.top - to.top}px)` +
      ` scale(${(from.width / to.width).toFixed(4)}, ${(from.height / to.height).toFixed(4)})`;
    sheet.style.opacity = "0";
    setTimeout(() => {
      histModal.hidden = true;
      sheet.style.cssText = "";
      document.body.classList.remove("locked");
      histSource?.focus({ preventScroll: true });
    }, 280);
    return;
  }
  histModal.hidden = true;
  document.body.classList.remove("locked");
  histSource?.focus({ preventScroll: true });
}

function setHistoryOpen(open) {
  $("history-panel").hidden = !open;
  $("history-open").setAttribute("aria-expanded", String(open));
  $("profile-rating").setAttribute("aria-expanded", String(open));
  if (open) {
    renderHistory();
    void syncHistory();
  }
}

$("history-open").onclick = () => setHistoryOpen($("history-panel").hidden);
$("profile-rating").onclick = () => {
  setHistoryOpen(true);
  const heading = $("history-heading");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
};

$("history-clear").onclick = async () => {
  const message = document.documentElement.lang === "en"
    ? "Clear the review history on all devices?"
    : "Очистить историю разборов на всех устройствах?";
  if (!window.confirm(message)) return;
  await queueHistory(async () => {
    try {
      const response = await fetch("/api/history", { method: "DELETE" });
      if (!response.ok) throw new Error("History deletion failed");
      historyClearedAt = (await response.json()).cleared_at;
      syncedHistory.clear();
      pendingHistory.clear();
      state.historyId = null;
      state.historySaveFailed = false;
      try {
        for (const key of [legacyHistoryKey(), ...historyEntryKeys()]) localStorage.removeItem(key);
      } catch { /* Серверная отметка исключает старые локальные записи. */ }
    } catch {
      state.historySaveFailed = true;
    }
    renderHistory();
  });
};

$("hist-close").onclick = closeHistory;
histModal.addEventListener("click", (e) => { if (e.target === histModal) closeHistory(); });
$("hist-prev").onclick = () => setHistPage(histPage - 1);
$("hist-next").onclick = () => setHistPage(histPage + 1);
histModal.querySelectorAll(".hist-tab").forEach((tab, i) => {
  tab.onclick = () => setHistPage(i);
});

document.addEventListener("keydown", (e) => {
  if (histModal.hidden) return;
  if (e.key === "Escape") closeHistory();
  if (e.key === "ArrowRight") setHistPage(histPage + 1);
  if (e.key === "ArrowLeft") setHistPage(histPage - 1);
});

// Страницы листаются и пальцем.
let swipeStart = null;
$("hist-slider").addEventListener("touchstart", (e) => {
  swipeStart = e.touches[0].clientX;
}, { passive: true });
$("hist-slider").addEventListener("touchend", (e) => {
  if (swipeStart === null) return;
  const shift = e.changedTouches[0].clientX - swipeStart;
  if (Math.abs(shift) > 60) setHistPage(histPage + (shift < 0 ? 1 : -1));
  swipeStart = null;
});

/* ---------- отзыв ---------- */

const feedbackImage = $("feedback-image");

feedbackImage.addEventListener("change", () => {
  const file = feedbackImage.files[0];
  $("image-name").textContent = file ? file.name : "Прикрепить картинку";
  $("image-pick").classList.toggle("filled", Boolean(file));
});

$("feedback-send").onclick = async () => {
  const text = $("feedback-text").value.trim();
  const errorBox = $("feedback-error");
  errorBox.innerHTML = "";

  if (!text) {
    errorBox.innerHTML = `<div class="err">Напишите, что хотите сообщить.</div>`;
    return;
  }

  const form = new FormData();
  form.append("text", text);
  if (feedbackImage.files[0]) form.append("image", feedbackImage.files[0]);

  const button = $("feedback-send");
  button.disabled = true;
  button.textContent = "Отправляю…";

  try {
    const res = await fetch("/api/feedback", { method: "POST", body: form });
    if (res.status === 401) { location.href = "/"; return; }
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Не получилось отправить.");

    $("feedback-form").hidden = true;
    $("feedback-done").hidden = false;
  } catch (err) {
    errorBox.innerHTML = `<div class="err">${escapeHTML(err.message)}</div>`;
  } finally {
    button.disabled = false;
    button.textContent = "Отправить";
  }
};

$("feedback-again").onclick = () => {
  $("feedback-text").value = "";
  feedbackImage.value = "";
  $("image-name").textContent = "Прикрепить картинку";
  $("image-pick").classList.remove("filled");
  $("feedback-done").hidden = true;
  $("feedback-form").hidden = false;
};

/* ---------- смена пароля ---------- */

const passModal = $("pass-modal");
const passForm = $("pass-form");
const passError = $("pass-error");
const passNote = $("pass-note");
const passSubmit = $("pass-submit");

// Те же требования, что и при регистрации. Сервер проверяет их повторно.
const PASS_CHECKS = {
  length: (v) => v.length >= 8,
  digit: (v) => /\d/.test(v),
  upper: (v) => /[A-ZА-ЯЁ]/.test(v),
  special: (v) => /[^A-Za-zА-Яа-яЁё0-9\s]/.test(v),
};

let passStage = "request";

function paintPassRules() {
  const value = passForm.password.value;
  let allGood = true;
  $("pass-rules").querySelectorAll("li").forEach((item) => {
    const ok = PASS_CHECKS[item.dataset.rule](value);
    item.classList.toggle("ok", ok);
    if (!ok) allGood = false;
  });
  return allGood;
}

passForm.password.addEventListener("input", () => {
  if (passStage === "confirm") paintPassRules();
});

function setPassStage(stage) {
  passStage = stage;
  const confirming = stage === "confirm";

  $("pass-sub").textContent = confirming
    ? "Введите код из письма и придумайте новый пароль."
    : "Пришлём код на вашу почту.";
  $("pass-code-field").hidden = !confirming;
  $("pass-new-field").hidden = !confirming;
  $("pass-repeat-field").hidden = !confirming;
  $("pass-rules").hidden = !confirming;
  passSubmit.textContent = confirming ? "Сменить пароль" : "Прислать код";

  passError.hidden = true;
  if (confirming) paintPassRules();
}

$("change-password").onclick = () => {
  closeUserMenu();
  passForm.reset();
  passNote.hidden = true;
  setPassStage("request");
  passModal.hidden = false;
};

$("pass-close").onclick = () => { passModal.hidden = true; };
passModal.addEventListener("click", (e) => { if (e.target === passModal) passModal.hidden = true; });

passForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  passError.hidden = true;

  const email = document.querySelector(".user .who i").textContent.trim();
  passSubmit.disabled = true;

  try {
    if (passStage === "request") {
      passSubmit.textContent = "Отправляю…";
      const res = await fetch("/api/auth/reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail || "Не получилось.");

      setPassStage("confirm");
      passNote.textContent = body.mail_configured
        ? `Код отправлен на ${email}.`
        : "Почтовый сервер не настроен, код записан в журнал сервера.";
      passNote.hidden = false;
      return;
    }

    if (passForm.code.value.trim().length !== 6) throw new Error("Код состоит из шести цифр.");
    if (!paintPassRules()) throw new Error("Пароль не отвечает требованиям ниже.");
    if (passForm.password.value !== passForm.password_repeat.value) {
      throw new Error("Пароли не совпадают.");
    }

    passSubmit.textContent = "Меняю…";
    const res = await fetch("/api/auth/reset/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        code: passForm.code.value.trim(),
        password: passForm.password.value,
        password_repeat: passForm.password_repeat.value,
      }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail || "Не получилось.");

    passModal.hidden = true;
    // Смена пароля закрывает прежние входы, поэтому страница открывается заново.
    location.reload();
  } catch (err) {
    passError.textContent = err.message;
    passError.hidden = false;
  } finally {
    passSubmit.disabled = false;
    // Подпись берётся по текущему этапу: после перехода ко второму шагу
    // возврат к прежнему тексту сбил бы кнопку.
    passSubmit.textContent = passStage === "confirm" ? "Сменить пароль" : "Прислать код";
  }
});

// Первый раздел заменяет запись в истории, а не добавляет новую,
// иначе первое нажатие «назад» никуда не ведёт.
history.replaceState({ step: 0 }, "", "#" + STEPS[0].slug);
go(0, false);

// На узком экране профиль переносится в верхнюю полосу, к кнопке отзыва:
// на телефоне он занимал отдельную строку под заголовком раздела.
const userWrap = document.querySelector(".user-wrap");
const railBar = document.querySelector(".rail");
const topbarRight = document.querySelector(".topbar-right");

if (userWrap && railBar && topbarRight) {
  const narrowScreen = window.matchMedia("(max-width: 720px)");

  function placeUserWrap() {
    const target = narrowScreen.matches ? railBar : topbarRight;
    if (userWrap.parentElement !== target) target.appendChild(userWrap);
  }

  placeUserWrap();
  narrowScreen.addEventListener("change", placeUserWrap);
}
