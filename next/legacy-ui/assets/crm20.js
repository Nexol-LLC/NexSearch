/* NexSearch 2.1: home workspace, timezone map, unified CRM, 12-step deals, merged services. */
(() => {
'use strict';

/* ------------------------------------------------------------------ helpers */
const H20 = value => esc(value ?? '');
const el20 = id => document.getElementById(id);
const val20 = id => { const el = el20(id); return el ? el.value : ''; };
const checked20 = id => !!el20(id)?.checked;
const num20 = value => {
  const text = String(value ?? '').trim().replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};
const rub20 = value => {
  if (value == null || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(n) + ' ₽';
};
const dt20 = value => value ? new Date(value).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
const day20 = value => value ? new Date(value).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
const ls20 = {
  get(key, fallback) { try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* local storage is optional */ } }
};
const debounce20 = (fn, ms = 250) => { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); }; };
const uuid20 = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
const userKey20 = suffix => 'nexsearch.' + suffix + '.' + (user?.id || 'anon');
const noticeError20 = error => notice(error?.message || String(error), true);
const call20 = (path, method = 'GET', body) => api('/api/' + path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const bytes20 = n => { const v = Number(n) || 0; return v >= 1048576 ? (v / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(v / 1024)) + ' КБ'; };
const fileBase6420 = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
  reader.onerror = () => reject(new Error('Не удалось прочитать файл ' + file.name));
  reader.readAsDataURL(file);
});
const downloadBlob20 = (blob, name) => {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};
const mainEl20 = document.querySelector('main');

/* ------------------------------------------------------------------ state */
let active20 = 'home';               // home | crm | rates | tools | delegated view
let crmTab20 = ls20.get('crm.tab', 'leads');
let clientsOpen20 = ls20.get('crm.clientsOpen', true);
let clientsSub20 = ls20.get('crm.clientsSub', 'contacts');
let serviceTab20 = { rates: ls20.get('svc.rates', 'calculator'), tools: ls20.get('svc.tools', 'clock') };
let homeOrder20 = ls20.get(userKey20('home-order'), ['search', 'map', 'stats', 'tasks']);
let homeEditing20 = false;
let homeTimer20 = null, tzTimer20 = null, leadDrag20 = null, dealDrag20 = null;
let currentDeal20 = null, currentSteps20 = null, currentDealId20 = null, selectedStep20 = 1, dealDirtyWarn = false;

const RATE_MODES20 = [['without', 'Без НДС'], ['add', 'Начислить НДС'], ['extract', 'НДС в сумме']];
const RATE_VALUES20 = [0, 5, 7, 10, 20, 22];
const DEAL_STAGES20 = [
  ['draft', 'Черновики'], ['confirmed', 'Согласованы'], ['transit', 'В пути'],
  ['delivered', 'Доставлены'], ['closed', 'Архив'], ['cancelled', 'Отменены']
];
const DEAL_VISIBLE_STAGES20 = ['draft', 'confirmed', 'transit', 'delivered', 'closed', 'cancelled'];
const STEP_HINTS20 = {
  1: 'Загрузите документы перевозчика: ВУ, СТС, паспорт, ДОПОГ при наличии, ВНЖ. ИИ-агент распознает документы и покажет сводку.',
  2: 'Проверка службой безопасности ТЛК. Для нового клиента шаг необязателен; требуется право сотрудника на проверку СБ.',
  3: 'Подготовьте договор-заявку и отправьте его на подпись руководителю отдела.',
  4: 'Отправьте подписанную договор-заявку клиенту на почту. Проверьте текст письма и адресата.',
  5: 'Отправьте подписанную договор-заявку перевозчику на почту. Проверьте текст письма и адресата.',
  6: 'Ожидайте поручение экспедитора от клиента. Зафиксируйте полученные сведения в заметке.',
  7: 'Оформите электронное закрывающее заявление (ЭЗЗ).',
  8: 'Отправьте ЭЗЗ на подписание руководителю отдела.',
  9: 'Сформируйте и подпишите ЭТРН, титул 1.',
  10: 'ЭТРН, титул 2 — водитель.',
  11: 'Выгрузка, ЭТРН титул 3.',
  12: 'ЭТРН титул 4 — перевозчик.'
};

/* ------------------------------------------------------------------ navigation */
Object.assign(names, { search: 'Главная', crm: 'CRM', rates: 'Ставки и маршруты', tools: 'Сервисы', vat: 'Калькулятор НДС', assistant: 'NexGPT' });

function sidebarButton20(key, label, icon) {
  const b = document.createElement('button');
  b.type = 'button'; b.dataset.view = key;
  b.innerHTML = `<span aria-hidden="true">${typeof icon162 === 'function' ? icon162(icon) : '•'}</span>${esc(label)}`;
  b.setAttribute('aria-label', label);
  b.onclick = () => { if (key !== 'search') { readonly = false; teamPerson = null; workspaceOwner = null; } show(key); };
  return b;
}
function rebuildNav20() {
  const nav = document.querySelector('.sidebar nav');
  if (!nav) return;
  const old = new Map([...document.querySelectorAll('.sidebar [data-view]')].map(b => [b.dataset.view, b]));
  const team = old.get('team') || document.querySelector('#team-tab');
  const history = old.get('history') || document.querySelector('#history-tab');
  nav.replaceChildren();
  const addGroup = (title, items, management) => {
    const group = document.createElement('div'); group.className = 'nav-group162';
    const caption = document.createElement('div'); caption.className = 'nav-caption' + (management ? ' management' : ''); caption.textContent = title;
    group.append(caption);
    for (const [key, label, icon] of items) {
      if (key === 'team' && team) { team.innerHTML = `<span aria-hidden="true">${typeof icon162 === 'function' ? icon162('team') : '♧'}</span>Сотрудники`; group.append(team); continue; }
      if (key === 'history' && history) { history.innerHTML = `<span aria-hidden="true">${typeof icon162 === 'function' ? icon162('history') : '◷'}</span>История действий`; group.append(history); continue; }
      group.append(sidebarButton20(key, label, icon));
    }
    nav.append(group);
  };
  addGroup('РАБОТА', [['search', 'Главная', 'search'], ['crm', 'CRM', 'clients'], ['mail', 'Почта', 'mail'], ['assistant', 'NexGPT', 'today']]);
  addGroup('ИНСТРУМЕНТЫ', [['pack', 'Погрузка', 'pack'], ['rates', 'Ставки и маршруты', 'rates'], ['tools', 'Сервисы', 'tools']]);
  addGroup('УПРАВЛЕНИЕ', [['team', 'Сотрудники', 'team'], ['history', 'История действий', 'history']], true);
  if (team) team.hidden = !(user && user.role !== 'logist');
  if (history) history.hidden = !(user && user.role !== 'logist');
  const mgmt = nav.querySelector('.nav-caption.management'); if (mgmt) mgmt.hidden = !(user && user.role !== 'logist');
  for (const key of ['today', 'tasks', 'deals', 'clients', 'carriers', 'maps', 'vat']) {
    if (old.get(key) && !nav.contains(old.get(key))) { old.get(key).hidden = true; old.get(key).style.display = 'none'; old.get(key).setAttribute('aria-hidden', 'true'); document.body.append(old.get(key)); }
  }
}
function markNav20(key) {
  const map = { search: 'search', crm: 'crm', clients: 'crm', carriers: 'crm', deals: 'crm', rates: 'rates', maps: 'rates', tools: 'tools', mail: 'mail', assistant: 'assistant', pack: 'pack', team: 'team', history: 'history', today: 'today', tasks: 'tasks' };
  const target = map[key] || key;
  document.querySelectorAll('.sidebar [data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === target));
}

/* ------------------------------------------------------------------ home page */
const homePage20 = document.createElement('section');
homePage20.id = 'home20-view'; homePage20.hidden = true;
homePage20.innerHTML = `
  <div id="home20-editbar" class="home20-editbar" hidden>
    <strong>Редактирование рабочего пространства</strong>
    <span>Перетаскивайте виджеты за заголовок или за маркер ⋮⋮. Порядок сохраняется для вашего профиля.</span>
    <span class="grow"></span>
    <button type="button" id="home20-edit-done" class="primary">Готово</button>
  </div>
  <div id="home20-grid" class="home20-grid"></div>`;
mainEl20.append(homePage20);

const WIDGETS20 = {
  search: { title: 'Поиск компаний', eyebrow: 'ПОИСК', cls: 'hw-search', html: () => `
    <header><span class="hw-grip20" title="Перетащить">⋮⋮</span><h2>Поиск компаний</h2><span class="eyebrow">ПОИСК</span></header>
    <div class="hw-search-zone">
      <h3>Найти новых клиентов</h3>
      <p class="hw-note20">Настройте критерии и запустите поиск. Найденные компании попадут в CRM → Лиды в колонку «Новый/Неразобранное».</p>
      <div id="hw20-criteria"></div>
      <div class="hw-inn20">
        <label class="hw-inn-label" for="hw20-inn">Знаете компанию? Найдите её по ИНН — загрузим данные из реестра и добавим в вашу базу</label>
        <div class="hw-inn-row">
          <input id="hw20-inn" inputmode="numeric" maxlength="10" placeholder="ИНН организации · 10 цифр" autocomplete="off" aria-label="ИНН организации">
          <button type="button" id="hw20-inn-go">Найти по ИНН</button>
        </div>
        <div id="hw20-inn-status" class="hw-inn-status" role="status"></div>
      </div>
      <div class="hw-search-actions">
        <button type="button" id="hw20-start" class="primary">Начать поиск ↗</button>
        <button type="button" id="hw20-stop" hidden>Остановить поиск</button>
        <button type="button" id="hw20-filters">Фильтры</button>
        <button type="button" id="hw20-to-leads">Открыть лиды →</button>
      </div>
      <div id="hw20-job" class="hw-job20" hidden></div>
    </div>` },
  map: { title: 'Часовые пояса России', eyebrow: 'ВРЕМЯ', cls: 'hw-map', html: () => `
    <header><span class="hw-grip20" title="Перетащить">⋮⋮</span><h2>Часовые пояса России</h2><span class="eyebrow">ВРЕМЯ</span></header>
    <div class="tz20-searchwrap">
      <div class="tz20-head">
        <span class="tz20-search-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.4 4.4"/></svg></span>
        <input id="tz20-search" type="search" placeholder="Найти любой город России" autocomplete="off" spellcheck="false" aria-label="Поиск города" role="combobox" aria-expanded="false" aria-controls="tz20-suggest">
        <button type="button" id="tz20-clear" title="Очистить поиск" aria-label="Очистить поиск">×</button>
      </div>
      <div id="tz20-suggest" class="tz20-suggest" hidden role="listbox"></div>
    </div>
    <div class="tz20-mapwrap"><div id="tz20-map" class="tz20-map"></div></div>
    <div class="tz20-info" id="tz20-info" aria-live="polite"></div>` },
  stats: { title: 'Сводка CRM', eyebrow: 'СВОДКА', cls: 'hw-stats', html: () => `
    <header><span class="hw-grip20" title="Перетащить">⋮⋮</span><h2>Сводка CRM</h2><span class="eyebrow">СВОДКА</span></header>
    <div id="hw20-stats" class="hw-stats-grid20"><div class="hw-empty20">Загружаем данные…</div></div>` },
  tasks: { title: 'Задачи', eyebrow: 'ЗАДАЧИ', cls: 'hw-tasks', html: () => `
    <header><span class="hw-grip20" title="Перетащить">⋮⋮</span><h2>Задачи</h2><span class="eyebrow">ЗАДАЧИ</span><button type="button" id="hw20-all-tasks">Все задачи →</button></header>
    <div id="hw20-tasks" class="hw-tasks-list20"><div class="hw-empty20">Загружаем задачи…</div></div>` }
};

function orderedWidgets20() {
  const known = Object.keys(WIDGETS20);
  const order = homeOrder20.filter(k => known.includes(k));
  for (const k of known) if (!order.includes(k)) order.push(k);
  return order;
}
function renderHome20() {
  const grid = el20('home20-grid'); if (!grid) return;
  grid.innerHTML = orderedWidgets20().map(key => `<article class="home20-widget ${WIDGETS20[key].cls}" data-hw="${key}" draggable="false">${WIDGETS20[key].html()}</article>`).join('');
  grid.classList.toggle('home20-editing', homeEditing20);
  const bar = el20('home20-editbar'); if (bar) bar.hidden = !homeEditing20;
  wireHomeWidgets20();
}
function wireHomeWidgets20() {
  el20('hw20-filters').onclick = () => { if (typeof buildCriteria === 'function') buildCriteria(); el20('criteria-dialog')?.showModal(); };
  wireInnLookup20(el20('hw20-inn'), el20('hw20-inn-go'), el20('hw20-inn-status'));
  el20('hw20-start').onclick = startHomeSearch20;
  el20('hw20-stop').onclick = stopHomeSearch20;
  el20('hw20-to-leads').onclick = () => showCrm20('leads');
  el20('hw20-all-tasks').onclick = () => show('tasks');
  el20('home20-edit-done').onclick = () => endHomeEdit20();
  wireTimezone20();
  wireWidgetDrag20();
  refreshHomeMeta20();
  refreshHomeJob20();
  loadHomeStats20();
  loadHomeTasks20();
}
function normInn20(value) { return String(value || '').replace(/\D+/g, '').slice(0, 10); }
function innErrorMessage20(error) {
  if (error?.status === 422) return 'Проверьте ИНН и статус организации — компания должна быть действующей.';
  if (error?.status === 409) return error.message || 'Компания уже закреплена за другим сотрудником.';
  return error?.message || 'Не удалось проверить ИНН.';
}
function bindInnInput20(input) {
  if (!input) return;
  input.addEventListener('input', () => {
    const clean = normInn20(input.value);
    if (input.value !== clean) input.value = clean;
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); input.closest('.hw-inn-row, .inn20-dialog-row')?.querySelector('button')?.click(); }
  });
}
function wireInnLookup20(input, button, status, opts = {}) {
  if (!input || !button) return;
  bindInnInput20(input);
  const setStatus = (text, bad = false) => { if (status) { status.textContent = text || ''; status.classList.toggle('error', !!bad); } };
  button.onclick = async () => {
    const inn = normInn20(input.value);
    if (!/^\d{10}$/.test(inn)) { setStatus('Нужен ИНН организации из 10 цифр', true); input.focus(); return; }
    button.disabled = true; setStatus('Проверяем компанию в реестре…');
    try {
      const result = await api('/api/search/inn', { method: 'POST', body: JSON.stringify({ inn }) });
      const company = result.company || {};
      const name = company.name || company.co_name || company.co_inn || inn;
      setStatus((result.added ? 'Компания найдена и добавлена: ' : 'Компания уже есть в вашей базе: ') + name);
      notice((result.added ? 'Компания «' + name + '» добавлена в вашу базу' : 'Компания «' + name + '» уже есть в вашей базе'));
      try { await refreshState(); } catch { /* optional */ }
      if (opts.after) await opts.after(result);
      if (company.id) {
        const open = () => openCompany20(company.id, { name, onSaved: opts.reload });
        if (typeof openCompany20 === 'function') open(); else notice('Компания добавлена в лиды', true);
      }
    } catch (error) {
      setStatus(innErrorMessage20(error), true);
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  };
}
function openInnDialog20(after) {
  openEditor('Поиск компании по ИНН', `<p class="muted20">Введите ИНН организации из 10 цифр. Карточка загружается из реестра (Чекко / ФНС); действующая компания попадёт в ваши лиды, после чего её можно взять в работу и в клиентскую базу.</p>
    <label>ИНН организации<input id="inn20-dialog-input" inputmode="numeric" maxlength="10" placeholder="10 цифр" autocomplete="off" required></label>
    <p class="muted20">Если компания уже закреплена за другим сотрудником, дубликат не создаётся.</p>`, async () => {
    const inn = normInn20(val20('inn20-dialog-input'));
    if (!/^\d{10}$/.test(inn)) throw new Error('Нужен ИНН организации из 10 цифр');
    const result = await api('/api/search/inn', { method: 'POST', body: JSON.stringify({ inn }) });
    const company = result.company || {};
    notice(result.added ? 'Компания добавлена в вашу базу' : 'Компания уже есть в вашей базе');
    return async () => {
      try { await refreshState(); } catch { /* optional */ }
      if (after) { try { await after(); } catch { /* optional */ } }
      if (company.id) await openCompany20(company.id, { name: company.name || company.co_name, onSaved: after });
    };
  });
  setTimeout(() => el20('inn20-dialog-input')?.focus(), 60);
}
function refreshHomeMeta20() {
  const box = el20('hw20-criteria'); if (!box) return;
  const c = typeof criteria === 'object' && criteria ? criteria : {};
  const chips = [];
  chips.push(`<span class="hw-chip20">Компаний: ${H20(c.company_count || 10)}</span>`);
  if ((c.sectors || []).length) chips.push(`<span class="hw-chip20">Сферы: ${c.sectors.length}</span>`);
  if ((c.revenue_segments || []).length) chips.push(`<span class="hw-chip20">Выручка: ${c.revenue_segments.length}</span>`);
  if (c.region) chips.push(`<span class="hw-chip20">Регион: ${H20(c.region)}</span>`);
  if (c.keywords) chips.push(`<span class="hw-chip20">Ключевое слово: ${H20(c.keywords)}</span>`);
  if (c.require_contacts) chips.push('<span class="hw-chip20">С контактами</span>');
  if (c.report_year) chips.push(`<span class="hw-chip20">Отчёт: ${H20(c.report_year)}</span>`);
  if (!(c.sectors || []).length && !(c.revenue_segments || []).length && !c.region && !c.keywords) chips.push('<span class="hw-chip20">Все действующие компании</span>');
  box.innerHTML = chips.join('');
}
function refreshHomeJob20() {
  const jobBox = el20('hw20-job'), start = el20('hw20-start'), stop = el20('hw20-stop');
  if (!jobBox) return;
  const job = (typeof state !== 'undefined' && state?.jobs || []).find(j => j && ['queued', 'running'].includes(j.status));
  start.disabled = !!job; stop.hidden = !job; jobBox.hidden = !job;
  if (!job) return;
  const pct = job.target ? Math.min(100, Math.round(job.added / job.target * 100)) : 35;
  jobBox.innerHTML = `<strong>${H20(job.message || 'Идёт поиск компаний…')}</strong><div class="hw-progress20"><span style="width:${pct}%"></span></div>
    <div style="margin-top:6px">Найдено: ${H20(job.added || 0)}${job.target ? ' из ' + H20(job.target) : ''} · отсеяно: ${H20(job.rejected || 0)} · повторов: ${H20(job.duplicates || 0)}</div>`;
}
async function startHomeSearch20() {
  const button = el20('hw20-start'); if (button) button.disabled = true;
  try {
    const target = Number(criteria?.company_count) || 10;
    await api('/api/search', { method: 'POST', body: JSON.stringify({ target, criteria }) });
    lastVersion = '';
    await refreshState();
    refreshHomeJob20();
    notice('Поиск запущен. Найденные компании появятся в CRM → Лиды.');
  } catch (error) { noticeError20(error); if (button) button.disabled = false; }
}
async function stopHomeSearch20() {
  const job = (state?.jobs || []).find(j => ['queued', 'running'].includes(j.status));
  if (!job) return;
  try { await api('/api/search/' + job.id + '/stop', { method: 'POST', body: '{}' }); await refreshState(); refreshHomeJob20(); notice('Поиск остановлен. Уже найденные компании сохранены.'); }
  catch (error) { noticeError20(error); }
}
const STAT_ICONS20 = {
  leads: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z"/></svg>',
  companies: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16"/><path d="M15 9h4a1 1 0 0 1 1 1v11"/><path d="M8 8h3M8 12h3M8 16h3M2 21h20"/></svg>',
  contacts: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2.5"/><circle cx="12" cy="10" r="2.6"/><path d="M7.5 17c.8-1.9 2.5-2.8 4.5-2.8s3.7.9 4.5 2.8"/></svg>',
  deals: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5 12 3l9 4.5-9 4.5-9-4.5Z"/><path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5"/></svg>',
  tasks_open: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.4 2.4 4.6-4.8"/></svg>'
};
async function loadHomeStats20() {
  const box = el20('hw20-stats'); if (!box) return;
  try {
    const s = await api('/api/crm/summary');
    if (!el20('hw20-stats')) return;
    const items = [
      ['leads', s.leads?.total || 0, 'Лиды', `Новых: ${s.leads?.new || 0} · ТЛК: ${s.leads?.tlk || 0} · Отказ: ${s.leads?.refused || 0}`, 'leads', 'leads'],
      ['companies', s.companies || 0, 'Компании', 'Клиентская база', 'clients', 'companies'],
      ['contacts', s.contacts || 0, 'Контакты', 'Справочник контактов', 'clients', 'contacts'],
      ['deals', s.deals?.active || 0, 'Активные сделки', `В архиве: ${s.deals?.archive || 0}`, 'deals', 'deals'],
      ['tasks_open', s.tasks_open || 0, 'Открытые задачи', 'В работе и просроченные', 'tasks', 'tasks_open']
    ];
    box.innerHTML = items.map(([key, value, label, sub, tab, tone]) => `<button type="button" class="hw-stat20 tone-${tone}" data-hw-stat="${esc(tab)}">
      <span class="hw-stat-top"><span class="hw-stat-ico" aria-hidden="true">${STAT_ICONS20[tone] || ''}</span><span class="hw-stat-go" aria-hidden="true">↗</span></span>
      <strong>${H20(value)}</strong>
      <span class="hw-stat-label">${esc(label)}</span>
      <small>${esc(sub)}</small>
    </button>`).join('');
    box.querySelectorAll('[data-hw-stat]').forEach(b => b.onclick = () => { const t = b.dataset.hwStat; if (t === 'tasks') show('tasks'); else showCrm20(t); });
  } catch (error) { if (el20('hw20-stats')) box.innerHTML = `<div class="hw-empty20">${H20(error.message)}</div>`; }
}
async function loadHomeTasks20() {
  const box = el20('hw20-tasks'); if (!box) return;
  try {
    const data = await api('/api/tasks');
    if (!el20('hw20-tasks')) return;
    const tasks = (data.tasks || []).filter(t => t.status === 'open').sort((a, b) => new Date(a.due_at || 0) - new Date(b.due_at || 0)).slice(0, 8);
    if (!tasks.length) { box.innerHTML = `<div class="hw-empty20 hw-empty-tasks"><span class="hw-empty-ico" aria-hidden="true">✓</span><strong>Открытых задач нет</strong><small>Задачи по сделкам и напоминания появятся здесь.</small></div>`; return; }
    box.innerHTML = tasks.map(t => `<div class="hw-task20${t.priority === 'high' ? ' high20' : ''}" role="button" tabindex="0" data-hw-task="${H20(t.id)}">
      <span class="hw-task-dot" aria-hidden="true"></span><div class="hw-task-body"><strong>${H20(t.title)}</strong><small>${H20(t.company_name || 'Без компании')}${t.deal_step ? ' · шаг ' + H20(t.deal_step) : ''}${t.priority === 'high' ? ' · высокий приоритет' : ''}</small><time>${esc(dt20(t.due_at))}</time></div></div>`).join('');
    const open = async id => {
      const task = (data.tasks || []).find(t => t.id === id);
      if (!task) return;
      if (typeof editTask14 === 'function') { try { await editTask14(task); return; } catch { /* fallback */ } }
      show('tasks');
    };
    box.querySelectorAll('[data-hw-task]').forEach(row => {
      row.onclick = () => open(row.dataset.hwTask);
      row.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(row.dataset.hwTask); } };
    });
  } catch (error) { if (el20('hw20-tasks')) box.innerHTML = `<div class="hw-empty20">${H20(error.message)}</div>`; }
}
function setHomeEditing20(on) {
  homeEditing20 = on;
  const grid = el20('home20-grid'); if (!grid) return;
  grid.classList.toggle('home20-editing', on);
  const bar = el20('home20-editbar'); if (bar) bar.hidden = !on;
  if (!on) { homeOrder20 = orderedWidgets20(); ls20.set(userKey20('home-order'), homeOrder20); }
}
function endHomeEdit20() { setHomeEditing20(false); renderHome20(); }
function wireWidgetDrag20() {
  const grid = el20('home20-grid'); if (!grid) return;
  grid.querySelectorAll('.home20-widget').forEach(w => {
    attachPointerDrag20(w, {
      targetSel: '.home20-widget',
      dragClass: 'dragging20', overClass: 'dragover20',
      getPayload: () => homeEditing20 ? w.dataset.hw : null,
      onDrop: (dragKey, target) => {
        if (target.dataset.hw === dragKey) return;
        const order = [...grid.querySelectorAll('.home20-widget')].map(x => x.dataset.hw);
        const from = order.indexOf(dragKey), to = order.indexOf(target.dataset.hw);
        if (from < 0 || to < 0) return;
        order.splice(from, 1); order.splice(to, 0, dragKey);
        homeOrder20 = order; ls20.set(userKey20('home-order'), order);
        const dragged = grid.querySelector(`[data-hw="${dragKey}"]`);
        if (dragged) target.parentNode.insertBefore(dragged, target.dataset.hw === order[to + 1] ? target : target.nextSibling);
        renderHome20KeepEdit();
      },
    });
  });
  grid.oncontextmenu = e => {
    if (!e.target.closest('.home20-widget')) return;
    e.preventDefault(); openHomeContext20(e.clientX, e.clientY);
  };
}
function renderHome20KeepEdit20() {
  // re-render only the DOM grid without losing editing state or reloading data
  const grid = el20('home20-grid'); if (!grid) return;
  grid.innerHTML = orderedWidgets20().map(key => `<article class="home20-widget ${WIDGETS20[key].cls}" data-hw="${key}" draggable="false">${WIDGETS20[key].html()}</article>`).join('');
  grid.classList.toggle('home20-editing', homeEditing20);
  wireHomeWidgets20();
}
const renderHome20KeepEdit = renderHome20KeepEdit20;
function openHomeContext20(x, y) {
  document.querySelectorAll('.home20-ctx').forEach(n => n.remove());
  const menu = document.createElement('div');
  menu.className = 'home20-ctx';
  menu.style.left = Math.min(window.innerWidth - 250, x) + 'px';
  menu.style.top = Math.min(window.innerHeight - 120, y) + 'px';
  menu.innerHTML = `<button type="button" data-hw-ctx="edit">✎ Редактировать рабочее пространство</button>
    <button type="button" data-hw-ctx="reset">↺ Сбросить расположение</button>`;
  document.body.append(menu);
  const close = () => menu.remove();
  setTimeout(() => document.addEventListener('pointerdown', function once(e) { if (!menu.contains(e.target)) { close(); document.removeEventListener('pointerdown', once); } }), 0);
  menu.querySelector('[data-hw-ctx="edit"]').onclick = () => { close(); if (!homeEditing20) setHomeEditing20(true); };
  menu.querySelector('[data-hw-ctx="reset"]').onclick = () => { close(); homeEditing20 = false; homeOrder20 = ['search', 'map', 'stats', 'tasks']; ls20.set(userKey20('home-order'), homeOrder20); renderHome20(); };
}

/* ------------------------------------------------------------------ timezone map */
const TZ_POP_FMT20 = new Intl.NumberFormat('ru-RU');
let tzCity20 = null, tzMap20 = null, tzSeq20 = 0;
let tzSuggestList20 = [], tzSuggestIndex20 = -1, tzDocBound20 = false;

function tzPop20(pop) { const n = Number(pop) || 0; return n ? TZ_POP_FMT20.format(n) : '—'; }
function tzNow20(city) {
  const now = new Date();
  let time = '—:—', date = '';
  try {
    time = new Intl.DateTimeFormat('ru-RU', { timeZone: city.tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(now);
    date = new Intl.DateTimeFormat('ru-RU', { timeZone: city.tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
  } catch { /* keep placeholders */ }
  return { time, date };
}
function tzOffsetNum20(city) { try { return Math.round(window.NexolTzMap.offsetOf(city.tz)); } catch { return 0; } }
function tzLabel20(city) {
  const off = tzOffsetNum20(city);
  if (off === 3) return 'UTC+3 · МСК';
  if (off > 3) return `UTC+${off} · МСК+${off - 3}`;
  return `UTC+${off} · МСК−${3 - off}`;
}
function tzResolve20(value) {
  if (!window.NexolTzMap || value == null || value === '') return null;
  try { return window.NexolTzMap.resolve(value); } catch { return null; }
}

function drawTimezones20() {
  const box = el20('tz20-map'), api = window.NexolTzMap;
  if (!box) return;
  if (!api) { box.innerHTML = '<div class="tz20-state tz20-error">Карта недоступна: модуль не загружен.</div>'; return; }
  const seq = ++tzSeq20;
  if (tzMap20 && typeof tzMap20.destroy === 'function') { try { tzMap20.destroy(); } catch { /* ignore */ } }
  tzMap20 = null;
  box.innerHTML = '<div class="tz20-state"><span class="tz20-spinner" aria-hidden="true"></span>Загружаем карту России…</div>';
  const initial = tzCity20 || tzResolve20(ls20.get(userKey20('tz-city'), null));
  api.render(box, {
    base: '/assets/',
    selected: initial ? initial.id : 'Москва',
    onSelect: city => selectTzCity20(city, { focus: false }),
    onReady: controller => { if (seq === tzSeq20) tzMap20 = controller; }
  }).then(controller => {
    if (seq !== tzSeq20) return;
    tzMap20 = controller;
    tzCity20 = controller.selected || initial;
    if (tzCity20) ls20.set(userKey20('tz-city'), tzCity20.id);
    updateTzInfo20();
    const input = el20('tz20-search');
    if (input && document.activeElement !== input && tzCity20) input.value = tzCity20.ru || tzCity20.name;
  }).catch(error => {
    if (seq !== tzSeq20 || el20('tz20-map') !== box) return;
    box.innerHTML = `<div class="tz20-state tz20-error">${H20(error?.message || 'Не удалось загрузить карту')}</div>`;
  });
}

function updateTzInfo20() {
  const box = el20('tz20-info'); if (!box) return;
  const city = tzCity20;
  if (!city) { box.innerHTML = ''; return; }
  const now = tzNow20(city), off = tzOffsetNum20(city);
  box.dataset.off = String(off);
  box.innerHTML = `
    <div class="tz20-info-place">
      <span class="tz20-pin" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg></span>
      <div class="tz20-info-text"><strong class="tz20-place">${H20(city.ru || city.name)}</strong><small class="tz20-reg">${H20(city.reg || 'Россия')}${city.pop ? ' · ' + H20(tzPop20(city.pop)) + ' чел.' : ''}</small></div>
    </div>
    <div class="tz20-info-clock">
      <span class="tz20-time">${H20(now.time)}</span>
      <span class="tz20-zone">${H20(tzLabel20(city))}</span>
      <small class="tz20-date">${H20(now.date)}</small>
    </div>`;
}

function selectTzCity20(city, opts = {}) {
  if (!city) return;
  tzCity20 = city;
  ls20.set(userKey20('tz-city'), city.id);
  if (tzMap20) { try { tzMap20.select(city, { focus: opts.focus === true }); } catch { /* the map may still be loading */ } }
  updateTzInfo20();
  const input = el20('tz20-search'); if (input) input.value = city.ru || city.name;
  hideTzSuggest20();
}

function hideTzSuggest20() {
  const sug = el20('tz20-suggest'); if (sug) { sug.hidden = true; sug.innerHTML = ''; }
  tzSuggestList20 = []; tzSuggestIndex20 = -1;
  const input = el20('tz20-search'); if (input) input.setAttribute('aria-expanded', 'false');
}
function paintTzSuggestActive20() {
  const sug = el20('tz20-suggest'); if (!sug) return;
  sug.querySelectorAll('[data-tz-opt]').forEach((b, i) => {
    b.classList.toggle('active20', i === tzSuggestIndex20);
    b.setAttribute('aria-selected', i === tzSuggestIndex20 ? 'true' : 'false');
    if (i === tzSuggestIndex20) b.scrollIntoView({ block: 'nearest' });
  });
}
function renderTzSuggest20(query) {
  const sug = el20('tz20-suggest'), input = el20('tz20-search'), api = window.NexolTzMap;
  if (!sug || !input || !api) return;
  const q = String(query || '').trim();
  if (!q) { hideTzSuggest20(); return; }
  const list = api.search(q).slice(0, 8);
  tzSuggestList20 = list; tzSuggestIndex20 = list.length ? 0 : -1;
  input.setAttribute('aria-expanded', 'true');
  if (!list.length) {
    sug.hidden = false;
    sug.innerHTML = '<div class="tz20-suggest-empty">Город не найден. Введите название полностью или начните с первых букв: «Каз», «Петропавловск», «Салехард».</div>';
    return;
  }
  sug.innerHTML = list.map((c, i) => {
    const off = tzOffsetNum20(c);
    let t = '—:—'; try { t = api.timeHM(c.tz); } catch { /* ignore */ }
    return `<button type="button" role="option" id="tz20-opt-${i}" data-tz-opt="${i}" aria-selected="${i === 0 ? 'true' : 'false'}" class="${i === 0 ? 'active20' : ''}">
      <span class="tz20-opt-main"><strong>${H20(c.ru || c.name)}</strong><small>${H20(c.reg || 'Россия')}${c.pop ? ' · ' + H20(tzPop20(c.pop)) + ' чел.' : ''}</small></span>
      <span class="tz20-opt-time"><b>${H20(t)}</b><small>${off === 3 ? 'МСК · UTC+3' : 'UTC+' + off}</small></span>
    </button>`;
  }).join('');
  sug.hidden = false;
  sug.querySelectorAll('[data-tz-opt]').forEach(b => {
    b.onmousedown = e => e.preventDefault();
    b.onclick = () => { const c = tzSuggestList20[Number(b.dataset.tzOpt)]; if (c) selectTzCity20(c, { focus: true }); };
  });
}

function wireTimezone20() {
  const input = el20('tz20-search'), sug = el20('tz20-suggest');
  if (!input || !sug) return;
  if (!window.NexolTzMap) {
    const box = el20('tz20-map'); if (box) box.innerHTML = '<div class="tz20-state tz20-error">Карта недоступна: модуль не загружен.</div>';
    return;
  }
  input.value = tzCity20 ? (tzCity20.ru || tzCity20.name) : '';
  drawTimezones20();
  if (homeTimer20) clearInterval(homeTimer20);
  homeTimer20 = setInterval(() => { if (view === 'home' && el20('tz20-info')) updateTzInfo20(); }, 1000);
  input.oninput = () => renderTzSuggest20(input.value);
  input.onfocus = () => { if (tzCity20 && input.value === (tzCity20.ru || tzCity20.name)) input.select(); };
  input.onblur = () => setTimeout(() => {
    if (document.activeElement === input || el20('tz20-search') !== input) return;
    if (!input.value.trim() && tzCity20) input.value = tzCity20.ru || tzCity20.name;
  }, 140);
  input.onkeydown = e => {
    const open = sug && !sug.hidden;
    if (e.key === 'ArrowDown' && open && tzSuggestList20.length) { e.preventDefault(); tzSuggestIndex20 = (tzSuggestIndex20 + 1) % tzSuggestList20.length; paintTzSuggestActive20(); return; }
    if (e.key === 'ArrowUp' && open && tzSuggestList20.length) { e.preventDefault(); tzSuggestIndex20 = (tzSuggestIndex20 - 1 + tzSuggestList20.length) % tzSuggestList20.length; paintTzSuggestActive20(); return; }
    if (e.key === 'Escape') { hideTzSuggest20(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const city = (open && tzSuggestIndex20 >= 0 && tzSuggestList20[tzSuggestIndex20]) || NexolTzMap.search(input.value.trim())[0];
      if (city) selectTzCity20(city, { focus: true });
      else notice('Город не найден на карте России. Проверьте название.', true);
    }
  };
  const clear = el20('tz20-clear');
  if (clear) clear.onclick = () => { input.value = ''; hideTzSuggest20(); input.focus(); };
  if (!tzDocBound20) {
    tzDocBound20 = true;
    document.addEventListener('click', e => {
      if (!e.target.closest || !e.target.closest('.tz20-searchwrap')) {
        const box = el20('tz20-suggest'); if (box && !box.hidden) hideTzSuggest20();
      }
    });
  }
}

/* ------------------------------------------------------------------ CRM shell */
const crmPage20 = document.createElement('section');
crmPage20.id = 'crm20-view'; crmPage20.hidden = true;
crmPage20.innerHTML = `
  <div class="crm20-tabs" role="tablist">
    <button type="button" class="crm20-tab" data-crmtab="leads" role="tab">Лиды <em id="crm20-leads-count"></em></button>
    <button type="button" class="crm20-tab" data-crmtab="clients" role="tab">Клиенты</button>
    <button type="button" class="crm20-tab" data-crmtab="deals" role="tab">Сделки</button>
    <button type="button" class="crm20-tab" data-crmtab="carriers" role="tab">Перевозчики</button>
  </div>
  <div id="crm20-pane" class="crm20-pane"></div>`;
mainEl20.append(crmPage20);
const crmPane20 = () => el20('crm20-pane');
let crmToken20 = 0;

function markCrmTabs20() {
  crmPage20.querySelectorAll('[data-crmtab]').forEach(b => {
    const active = b.dataset.crmtab === crmTab20;
    b.classList.toggle('active20', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
}
function applyCrmHeader20() {
  const titles = { leads: ['Лиды', 'Канбан лидов'], clients: ['Клиенты', 'Контакты и компании'], deals: ['Сделки', 'Канбан сделок · 12 шагов'], carriers: ['Перевозчики', 'База перевозчиков'] };
  const t = titles[crmTab20] || ['CRM', 'CRM'];
  const pt = el20('page-title'), ph = el20('page-heading'), pk = el20('page-kicker'), pm = el20('page-meta');
  if (pt) pt.textContent = 'CRM · ' + t[0]; if (ph) ph.textContent = t[1]; if (pk) pk.textContent = 'CRM';
  if (pm) pm.textContent = crmTab20 === 'leads' ? 'Лиды: этапы и зоны «Работает с ТЛК» / «Отказ»' : crmTab20 === 'deals' ? 'Сделки: строго пошаговое ведение и архив' : crmTab20 === 'clients' ? 'Контакты вручную и компании из лидов, взятых в работу' : 'Общая база перевозчиков';
}
function showCrm20(tab) {
  if (tab) {
    crmTab20 = tab; ls20.set('crm.tab', tab);
    if (tab === 'clients' && typeof clientsSub20 === 'string') clientsOpen20 = true;
  }
  return show('crm');
}
crmPage20.querySelectorAll('[data-crmtab]').forEach(b => b.onclick = () => {
  if (crmTab20 === b.dataset.crmtab) { refreshCrm20(); return; }
  crmTab20 = b.dataset.crmtab; ls20.set('crm.tab', crmTab20); markCrmTabs20(); refreshCrm20();
});
async function refreshCrm20() {
  markCrmTabs20();
  if (view === 'crm') applyCrmHeader20();
  const token = ++crmToken20;
  try {
    if (crmTab20 === 'leads') await renderLeads20(token);
    else if (crmTab20 === 'clients') await renderClients20(token);
    else if (crmTab20 === 'deals') await renderDeals20(token);
    else if (crmTab20 === 'carriers') await renderCarriers20(token);
  } catch (error) { if (token === crmToken20) { crmPane20().innerHTML = `<div class="crm20-empty">${H20(error.message)}</div>`; noticeError20(error); } }
}

/* ------------------------------------------------------------------ company card */
function companyRoleLabel20(role) { return { client: 'Клиент', carrier: 'Перевозчик', intermediary: 'Посредник' }[role] || role || 'Клиент'; }
function companyRoleOptions20(role) {
  return [['client', 'Клиент'], ['carrier', 'Перевозчик'], ['intermediary', 'Посредник']].map(([k, v]) => `<option value="${k}" ${(role || 'client') === k ? 'selected' : ''}>${v}</option>`).join('');
}
function openTransferCompany20(company, opts = {}) {
  if (!company?.id) return;
  api('/api/companies/' + company.id + '/transfer-targets').then(data => {
    const employees = data.employees || [];
    openEditor('Передать клиента', `<div class="prof20-transfer20"><strong>${H20(company.name || company.co_name || 'Компания')}</strong><p>Новому ответственному перейдут карточка, контакты и открытые задачи. Статус и история сохранятся.</p></div>
      <label>Новый ответственный<select id="transfer-owner162" required><option value="">Выберите сотрудника</option>${employees.map(p => `<option value="${H20(p.id)}">${H20([p.first_name, p.last_name].filter(Boolean).join(' '))}</option>`).join('')}</select></label>
      <label>Комментарий к передаче<textarea id="transfer-note162" rows="4" maxlength="3000" placeholder="Необязательно"></textarea></label>
      ${!employees.length ? '<p class="notice">Нет доступных сотрудников для передачи.</p>' : ''}`, async () => {
      const target = val20('transfer-owner162');
      if (!target) throw new Error('Выберите сотрудника');
      await api('/api/companies/' + company.id + '/transfer', { method: 'POST', body: JSON.stringify({ employee_id: target, revision: company.revision, note: val20('transfer-note162') }) });
      notice('Клиент передан');
      return async () => {
        try { await refreshState(); } catch { /* optional */ }
        if (opts.onSaved) { try { await opts.onSaved(); } catch { /* optional */ } }
        if (view === 'crm' && typeof refreshCrm20 === 'function') { try { await refreshCrm20(); } catch { /* optional */ } }
      };
    });
    const save = el20('save-editor');
    if (save) { save.textContent = 'Передать клиента'; save.disabled = !employees.length; }
  }).catch(noticeError20);
}

async function openCompany20(id, opts = {}) {
  if (!id) return;
  try {
    const [company, dealsData, mailData, contactsData, financialData] = await Promise.all([
      api('/api/companies/' + id),
      api('/api/deals?q=' + encodeURIComponent(opts.name || '')).catch(() => ({ deals: [] })),
      api('/api/mail/messages?company_id=' + id + '&limit=20').catch(() => ({ messages: [] })),
      api('/api/contacts?company_id=' + id).catch(() => ({ contacts: [] })),
      api('/api/company/' + id + '/financial').catch(() => ({ financial: null }))
    ]);
    const c = company || {};
    const name = c.name || c.co_name || opts.name || 'Компания';
    const inn = c.inn || c.co_inn || '';
    const role = c.role || 'client';
    const created = c.created_at || c.co_created_at || '';
    const owner = [c.owner_first_name, c.owner_last_name].filter(Boolean).join(' ') || c.owner || '—';
    const phones = (c.phones || []).filter(Boolean);
    const emails = (c.emails || []).filter(Boolean);
    const deals = (dealsData.deals || []).filter(d => d.company_id === id);
    const mail = mailData.messages || [];
    const manual = contactsData.contacts || [];
    const stage = c.board_stage ?? c.lead_stage ?? c.stage ?? '';
    const ogrn = c.ogrn || '';
    const kpp = c.kpp || '';
    const regDate = c.registration_date || '';
    const site = c.website || '';
    const lawStatus = c.status || '';
    const source = c.source || c.source_url || '';
    const myLead = c.employee_id === user?.id;
    const isTaken = c.is_client === true || c.lead_status === 'taken';
    const canTransfer = ['manager', 'director'].includes(user?.role) && !!c.employee_id && ['new', 'processing', 'taken'].includes(c.lead_status || 'new');
    const fin = { ...(c.financial && typeof c.financial === 'object' ? c.financial : {}), ...(financialData && typeof financialData.financial === 'object' && financialData.financial ? financialData.financial : {}) };
    const finReports = fin.reports && typeof fin.reports === 'object' ? fin.reports : {};
    const finYears = Object.keys(finReports).sort((a, b) => Number(b) - Number(a));
    const finYear = fin.year || (finYears[0] ? Number(finYears[0]) : null);
    const finMoney = v => { if (v == null || v === '') return 'Не опубликовано'; try { return typeof money === 'function' ? money(v) : rub20(v); } catch { return rub20(v); } };
    const reportValue = v => v && typeof v === 'object' ? (v['СумОтч'] ?? v['Сум'] ?? null) : v;
    const finNumber = (key, code) => {
      const direct = fin[key];
      if (direct != null && direct !== '') return direct;
      for (const y of finYears) {
        const v = reportValue((finReports[y] || {})[code]);
        if (v != null && v !== '') return v;
      }
      return null;
    };
    const finCards = [
      ['Выручка', finNumber('revenue_rub', '2110')],
      ['Чистая прибыль', finNumber('profit_rub', '2400')],
      ['Активы', finNumber('assets_rub', '1600')],
      ['Уставный капитал', finNumber('capital_rub', '1310')],
      ['Транспортный налог' + (fin.tax_year ? ' · ' + fin.tax_year : ''), finNumber('transport_tax_rub', null)]
    ];
    const reportLink = value => { const url = String(value || ''); return /^https?:\/\//i.test(url) ? url : ''; };
    const finReportsHtml = finYears.length ? `<details class="prof20-fin-reports20"><summary>Все отчёты по годам · ${H20(finYears.length)}</summary>
      <table class="prof20-fin-table20"><thead><tr><th>Год</th><th>Выручка</th><th>Прибыль</th><th>Активы</th><th>Отчёт</th></tr></thead><tbody>${finYears.map(y => {
        const r = finReports[y] || {};
        const link = reportLink(fin.report_links?.[y]);
        return `<tr><td>${H20(y)}</td><td>${H20(finMoney(reportValue(r['2110'])))}</td><td>${H20(finMoney(reportValue(r['2400'])))}</td><td>${H20(finMoney(reportValue(r['1600'])))}</td><td>${link ? `<a href="${esc(link)}" target="_blank" rel="noreferrer">PDF ↗</a>` : '—'}</td></tr>`;
      }).join('')}</tbody></table>
      ${finYears.map(y => `<details class="prof20-fin-all20"><summary>Все показатели отчёта · ${H20(y)}</summary><table class="prof20-fin-table20"><thead><tr><th>Код строки</th><th>Значение, ₽</th></tr></thead><tbody>${Object.entries(finReports[y] || {}).map(([code, value]) => `<tr><td>${H20(code)}</td><td>${typeof value === 'number' ? H20(finMoney(value)) : H20(typeof value === 'object' ? JSON.stringify(value) : value)}</td></tr>`).join('')}</tbody></table></details>`).join('')}
    </details>` : '';
    const financeHtml = `<div class="prof20-section prof20-fin20"><h3>Финансовые сведения${finYear ? ' · ' + H20(finYear) : ''}</h3>
      <div class="prof20-fin-grid">${finCards.map(([k, v]) => `<div><span>${esc(k)}</span><strong>${H20(finMoney(v))}</strong></div>`).join('')}</div>
      ${finReportsHtml}
      <p class="muted20">${H20(fin.message || 'Суммы в рублях. Источник: Чекко / ФНС.')}</p></div>`;
    const takeBar = isTaken
      ? `<div class="prof20-takebar20 is-in20"><span>Компания в клиентской базе — её можно выбрать в сделке и задачах.</span><span class="pill20 green">В клиентской базе</span></div>`
      : myLead ? `<div class="prof20-takebar20"><span>Компания в лидах. Отметьте, что связались, и возьмите в работу — она появится в «Клиенты → Компании».</span><button type="button" id="pc20-take" class="primary">Взять в работу и в клиенты</button></div>` : '';
    const transferHtml = canTransfer ? `<div class="prof20-toolrow20"><button type="button" id="pc20-transfer">Передать клиента</button><span class="muted20">Доступно руководителю отдела и генеральному директору</span></div>` : '';
    const workSection = myLead ? `<div class="prof20-section">
        <h3>Работа с компанией</h3>
        <div class="prof20-work-grid">
          <label>Статус клиента<select id="pc20-status">${Object.entries(statuses).map(([k, v]) => `<option value="${k}" ${(c.lead_status || 'new') === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          <label class="prof20-check20"><input type="checkbox" id="pc20-called" ${c.called ? 'checked' : ''}> Позвонили</label>
        </div>
        <label>Описание звонка<textarea id="pc20-call-note" maxlength="10000" placeholder="О чём договорились и что сделать дальше">${H20(c.call_note || '')}</textarea></label>
        ${isTaken ? `<label>Этап клиента<input id="pc20-stage" maxlength="500" value="${H20(c.stage || 'В работе')}" placeholder="Например: В работе"></label>
        <div class="form-grid">
          <label>Откуда<input id="pc20-origin" maxlength="200" value="${H20(c.origin || '')}"></label>
          <label>Куда<input id="pc20-destination" maxlength="200" value="${H20(c.destination || '')}"></label>
          <label>Груз<input id="pc20-cargo" maxlength="500" value="${H20(c.cargo || '')}"></label>
          <label>Масса, кг<input id="pc20-weight" type="number" min="0" max="1000000" step="1" value="${c.weight_kg == null ? '' : H20(c.weight_kg)}"></label>
        </div>` : '<p class="muted20">Чтобы клиент появился в клиентской базе, выберите статус «Взят в работу» и отметьте «Позвонили».</p>'}
        <div class="step20-actions"><button type="button" id="pc20-work-save" class="primary">Сохранить статус и данные клиента</button><span id="pc20-work-saved" class="muted20"></span></div>
      </div>` : '';
    const html = `
      <div class="prof20-grid">
        <div class="detail"><span>Название</span><strong>${H20(name)}</strong></div>
        <div class="detail"><span>ИНН</span><strong>${H20(inn || '—')}</strong></div>
        <div class="detail"><span>Ответственный</span><strong>${H20(owner)}</strong></div>
        <div class="detail"><span>Дата создания</span><strong>${esc(day20(created))}</strong></div>
        <div class="detail"><span>Роль</span><select id="pc20-role">${companyRoleOptions20(role)}</select></div>
        <div class="detail"><span>Этап лида</span><strong>${H20(stage || 'Новый/Неразобранное')}${c.board_zone === 'tlk' ? ' · Работает с ТЛК' : c.board_zone === 'refused' ? ' · Отказ' : ''}</strong></div>
        <div class="detail"><span>Телефоны</span><strong>${H20(phones.join(', ') || '—')}</strong></div>
        <div class="detail"><span>Почта</span><strong>${H20(emails.join(', ') || '—')}</strong></div>
        <div class="detail"><span>Руководитель</span><strong>${H20(c.director || '—')}</strong></div>
        <div class="detail"><span>Адрес</span><strong>${H20(c.legal_address || c.address || '—')}</strong></div>
        <div class="detail"><span>Сфера</span><strong>${H20(c.segment || '—')}</strong></div>
        <div class="detail"><span>Статус лида</span><strong>${H20(statuses[c.lead_status] || c.lead_status || '—')}</strong></div>
        ${lawStatus ? `<div class="detail"><span>Юр. статус</span><strong>${H20(lawStatus)}</strong></div>` : ''}
        ${ogrn ? `<div class="detail"><span>ОГРН</span><strong>${H20(ogrn)}</strong></div>` : ''}
        ${kpp ? `<div class="detail"><span>КПП</span><strong>${H20(kpp)}</strong></div>` : ''}
        ${regDate ? `<div class="detail"><span>Дата регистрации</span><strong>${H20(regDate)}</strong></div>` : ''}
        ${site ? `<div class="detail"><span>Сайт</span><strong><a href="${esc(/^https?:\/\//i.test(site) ? site : 'https://' + site)}" target="_blank" rel="noreferrer">${H20(site)}</a></strong></div>` : ''}
        ${source ? `<div class="detail"><span>Источник</span><strong>${/^https?:\/\//i.test(source) ? `<a href="${esc(source)}" target="_blank" rel="noreferrer">${H20(c.source || source)}</a>` : H20(source)}</strong></div>` : ''}
      </div>
      ${takeBar}
      ${transferHtml}
      ${financeHtml}
      ${workSection}
      ${c.call_note ? `<div class="prof20-section"><h3>Описание звонка</h3><p>${H20(c.call_note)}</p></div>` : ''}
      <div class="prof20-section">
        <h3>Дополнительно о компании</h3>
        <label class="step20-note-label"><textarea id="pc20-extra" maxlength="5000" placeholder="Произвольная информация о компании">${H20(c.extra_info || '')}</textarea></label>
        <div class="step20-actions"><button type="button" id="pc20-save" class="primary">Сохранить роль и информацию</button><span id="pc20-saved" class="muted20"></span></div>
      </div>
      <div class="prof20-section">
        <h3>Связанные сделки · ${deals.length}</h3>
        ${deals.length ? deals.map(d => `<div class="prof20-mail-item"><strong>№${H20(d.number)} · ${H20(d.title || '')}</strong><small>${H20(DEAL_STAGES20.find(s => s[0] === d.stage)?.[1] || d.stage || '')} · ${H20(d.details?.origin || '')} → ${H20(d.details?.destination || '')} · шаг ${H20(d.step || 0)}/12</small><p><button type="button" class="ds-link20" data-pc20-deal="${H20(d.id)}">Открыть сделку</button></p></div>`).join('') : '<p class="muted20">Связанных сделок пока нет.</p>'}
        <div class="step20-actions"><button type="button" id="pc20-new-deal">＋ Создать сделку</button></div>
      </div>
      <div class="prof20-section">
        <h3>Контакты компании · ${manual.length}</h3>
        ${manual.length ? manual.map(x => `<div class="prof20-mail-item"><strong>${H20(x.name || 'Контакт')}${x.position ? ' · ' + H20(x.position) : ''}</strong><small>${H20([...(x.phones || []), x.email].filter(Boolean).join(' · ') || '—')}</small>${x.description ? `<p>${H20(x.description)}</p>` : ''}</div>`).join('') : (phones.length || emails.length ? `<p class="muted20">${H20([...phones, ...emails].join(' · '))}</p>` : '<p class="muted20">Контакты не указаны.</p>')}
      </div>
      <div class="prof20-section">
        <h3>История сообщений с почты · ${mail.length}</h3>
        ${mail.length ? mail.slice(0, 12).map(m => `<div class="prof20-mail-item"><strong>${H20(m.subject || 'Без темы')}</strong><small>${esc(dt20(m.sent_at))} · ${H20(m.sender || '')}${(m.recipients || []).length ? ' → ' + H20([].concat(m.recipients).join(', ')) : ''}${m.seen ? '' : ' · не прочитано'}</small><p>${H20(m.preview || '')}</p></div>`).join('') : '<p class="muted20">Писем от компании не найдено.</p>'}
        <div class="step20-actions"><button type="button" id="pc20-mail">Открыть почту</button></div>
      </div>`;
    openEditor('Компания · ' + name, html, null);
    const saveButton = el20('pc20-save');
    if (saveButton) saveButton.onclick = async () => {
      saveButton.disabled = true;
      try {
        await api('/api/crm/companies/' + id, { method: 'PATCH', body: JSON.stringify({ role: val20('pc20-role'), extra_info: val20('pc20-extra') }) });
        const saved = el20('pc20-saved'); if (saved) saved.textContent = 'Сохранено';
        notice('Карточка компании обновлена');
        if (opts.onSaved) opts.onSaved();
      } catch (error) { noticeError20(error); const saved = el20('pc20-saved'); if (saved) saved.textContent = error.message; }
      finally { if (saveButton.isConnected) saveButton.disabled = false; }
    };
    const workSave = el20('pc20-work-save');
    if (workSave) workSave.onclick = async () => {
      workSave.disabled = true;
      const status = val20('pc20-status') || c.lead_status || 'new';
      const called = checked20('pc20-called');
      try {
        const updated = await api('/api/leads/' + id, { method: 'PATCH', body: JSON.stringify({ status, called, call_note: val20('pc20-call-note'), revision: c.revision ?? 0 }) });
        if (isTaken) {
          const fresh = await api('/api/companies/' + id).catch(() => null);
          const clientActive = fresh ? (fresh.is_client === true || fresh.lead_status === 'taken') : false;
          if (clientActive) {
            const weightText = val20('pc20-weight');
            const stageRes = await api('/api/clients/' + id + '/stage', { method: 'PATCH', body: JSON.stringify({ stage: val20('pc20-stage'), revision: fresh?.stage_revision ?? c.stage_revision ?? 0 }) });
            await api('/api/clients/' + id + '/route', { method: 'PATCH', body: JSON.stringify({ origin: val20('pc20-origin'), destination: val20('pc20-destination'), cargo: val20('pc20-cargo'), weight_kg: weightText === '' ? null : Number(weightText), revision: stageRes.revision }) });
          }
        }
        notice('Статус и данные клиента сохранены');
        try { await refreshState(); } catch { /* optional */ }
        if (opts.onSaved) { try { await opts.onSaved(updated); } catch { /* optional */ } }
        await openCompany20(id, opts);
      } catch (error) { noticeError20(error); const saved = el20('pc20-work-saved'); if (saved) saved.textContent = error.message; if (workSave.isConnected) workSave.disabled = false; }
    };
    const takeBtn = el20('pc20-take');
    if (takeBtn) takeBtn.onclick = async () => {
      takeBtn.disabled = true;
      try {
        const updated = await api('/api/leads/' + id, { method: 'PATCH', body: JSON.stringify({ status: 'taken', called: true, call_note: c.call_note || '', revision: c.revision ?? 0 }) });
        notice('Компания взята в работу и добавлена в клиенты');
        closeEditor();
        try { await refreshState(); } catch { /* optional */ }
        if (opts.onSaved) { try { await opts.onSaved(updated); } catch { /* optional */ } }
        if (view === 'crm' && typeof refreshCrm20 === 'function') refreshCrm20(); else loadHomeStats20();
      } catch (error) { noticeError20(error); if (takeBtn.isConnected) takeBtn.disabled = false; }
    };
    const transferBtn = el20('pc20-transfer');
    if (transferBtn) transferBtn.onclick = () => openTransferCompany20(c, opts);
    document.querySelectorAll('[data-pc20-deal]').forEach(b => b.onclick = () => { const dealId = b.dataset.pc20Deal; closeEditor(); openDeal20(dealId); });
    const newDeal = el20('pc20-new-deal');
    if (newDeal) newDeal.onclick = () => { closeEditor(); openDealCreate20({ company_id: id, company_name: name }); };
    const mailBtn = el20('pc20-mail');
    if (mailBtn) mailBtn.onclick = () => { closeEditor(); show('mail'); };
  } catch (error) { noticeError20(error); }
}

/* ------------------------------------------------------------------ leads kanban */
let leadBoard20 = { stages: [], zones: [] }, leadRows20 = [], leadQuery20 = '';
const leadName20 = c => c.name || c.co_name || c.company_name || 'Без названия';
const leadInn20 = c => c.inn || c.co_inn || '';
const leadStage20 = c => c.board_stage ?? c.lead_stage ?? '';
const leadZone20 = c => c.board_zone ?? c.zone ?? '';
function leadCard20(c, compact = false) {
  const note = c.call_note || c.note || '';
  const status = statuses[c.lead_status] || c.lead_status || '';
  return `<div class="leadcard20" draggable="false" data-lead-id="${H20(c.id)}" data-lead-rev="${H20(c.revision ?? 0)}" title="${esc(leadName20(c))}">
    <h4>${H20(leadName20(c))}</h4>
    <div class="lc-meta">${leadInn20(c) ? `<span>ИНН ${H20(leadInn20(c))}</span>` : ''}${status && !compact ? `<span class="pill20">${H20(status)}</span>` : ''}</div>
    ${note && !compact ? `<p>${H20(note)}</p>` : ''}
    ${c.assigned_to && !compact ? `<div class="lc-meta"><span>${H20(c.assigned_to)}</span></div>` : ''}
  </div>`;
}
async function renderLeads20(token) {
  const pane = crmPane20();
  pane.innerHTML = `<div class="crm20-toolbar">
      <input id="leads20-search" type="search" placeholder="Поиск по лидам: название, ИНН, заметка" value="${H20(leadQuery20)}">
      <span class="grow"></span>
      <button type="button" id="leads20-stages">⚙ Этапы</button>
      <button type="button" class="primary" id="leads20-add">＋ Этап</button>
    </div>
    <p class="hw-note20">Перетаскивайте карточки между этапами. Колонка «Новый/Неразобранное» фиксирована первой. Справа — зоны «Работает с ТЛК» и «Отказ»: в них можно перетащить любого клиента после контакта.</p>
    <div id="leads20-board" class="leads20-wrap"><div class="crm20-empty grow">Загружаем лиды…</div></div>`;
  el20('leads20-search').oninput = debounce20(e => { leadQuery20 = e.target.value.trim(); drawLeads20(); }, 200);
  el20('leads20-stages').onclick = editLeadStages20;
  el20('leads20-add').onclick = editLeadStages20;
  const [board, leads] = await Promise.all([api('/api/lead-board'), api('/api/leads')]);
  if (token !== crmToken20 || view !== 'crm' || crmTab20 !== 'leads') return;
  leadBoard20 = board; leadRows20 = leads.companies || [];
  const count = el20('crm20-leads-count'); if (count) count.textContent = leadRows20.length || '';
  drawLeads20();
}
function drawLeads20() {
  const box = el20('leads20-board'); if (!box) return;
  const q = leadQuery20.toLowerCase();
  const list = leadRows20.filter(c => !q || [leadName20(c), leadInn20(c), c.call_note || '', c.assigned_to || ''].join(' ').toLowerCase().includes(q));
  const zones = leadBoard20.zones?.length ? leadBoard20.zones : [{ key: 'tlk', name: 'Работает с ТЛК' }, { key: 'refused', name: 'Отказ' }];
  const stages = leadBoard20.stages?.length ? leadBoard20.stages : [{ key: '', name: 'Новый/Неразобранное', fixed: true }];
  const colHtml = stages.map((stage, index) => {
    const stageKey = stage.key ?? '';
    const cards = list.filter(c => leadZone20(c) === '' && leadStage20(c) === stageKey);
    return `<div class="leadcol20${stage.fixed ? ' fixed20' : ''}" data-lead-stage="${H20(stageKey)}" data-stage-index="${index}">
      <div class="leadcol20-head">
        ${stage.fixed ? '' : '<span class="col20-grip" title="Этап" aria-hidden="true">⋮⋮</span>'}
        <span class="col20-title">${H20(stage.name || stageKey || 'Новый/Неразобранное')}</span>
        <span class="col20-count">${cards.length}</span>
        ${stage.fixed ? '' : `<button type="button" class="col20-act" data-lead-stage-edit="${H20(stageKey)}" title="Переименовать этап">✎</button>`}
      </div>
      <div class="leadcol20-cards">${cards.map(c => leadCard20(c)).join('')}</div>
      ${stage.fixed ? '' : `<button type="button" class="leadcol20-add" data-lead-stage-add="${H20(stageKey)}">＋ Карточка</button>`}
    </div>`;
  }).join('');
  const zonesHtml = `<div class="leads20-zones">${zones.map(z => {
    const cards = list.filter(c => leadZone20(c) === z.key);
    return `<div class="zone20 zone20-${z.key === 'tlk' ? 'tlk' : 'refused'}" data-lead-zone="${H20(z.key)}">
      <h3>${H20(z.name || (z.key === 'tlk' ? 'Работает с ТЛК' : 'Отказ'))}<span>${cards.length}</span></h3>
      <div class="zone20-list">${cards.map(c => leadCard20(c, true)).join('')}</div>
    </div>`;
  }).join('')}</div>`;
  box.innerHTML = `<div class="leads20-cols">${colHtml}</div>${zonesHtml}`;
  wireLeadDnD20(box);
  box.querySelectorAll('.leadcard20').forEach(card => {
    card.addEventListener('click', () => { if (card.dataset.suppressClick20) return; const row = leadRows20.find(c => c.id === card.dataset.leadId); if (row) openCompany20(row.id, { name: leadName20(row), onSaved: () => {} }); });
  });
  box.querySelectorAll('[data-lead-stage-edit]').forEach(b => b.onclick = () => editLeadStages20(b.dataset.leadStageEdit));
  box.querySelectorAll('[data-lead-stage-add]').forEach(b => b.onclick = () => editLeadStages20(b.dataset.leadStageAdd, true));
}
/* Pointer-перетаскивание: HTML5 draggable в WKWebView (Tauri) не запускает drag-сессию,
   поэтому канбаны и виджеты перетаскиваются через pointer-события — работают в любом WebView. */
function attachPointerDrag20(el, { getPayload, onDrop, targetSel, dragClass = 'dragging20', overClass = 'drag-over20' }) {
  el.addEventListener('pointerdown', ev => {
    if (ev.button !== 0 || ev.pointerType === 'touch') return;
    if (ev.target.closest && ev.target.closest('button, input, select, textarea, a[href], [data-no-drag20]')) return;
    const payload = getPayload(); if (!payload) return;
    const startX = ev.clientX, startY = ev.clientY;
    let active = false, ghost = null, overEl = null;
    const stop = () => {
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', stop, true);
      if (ghost) ghost.remove();
      if (overEl) overEl.classList.remove(overClass);
      el.classList.remove(dragClass);
      if (active) { el.dataset.suppressClick20 = '1'; setTimeout(() => delete el.dataset.suppressClick20, 0); }
    };
    const move = e2 => {
      if (e2.pointerId !== ev.pointerId) return;
      if (!active) {
        if (Math.hypot(e2.clientX - startX, e2.clientY - startY) < 6) return;
        active = true;
        const r = el.getBoundingClientRect();
        ghost = el.cloneNode(true);
        ghost.classList.add('drag20-ghost'); ghost.classList.remove(dragClass);
        ghost.removeAttribute('id');
        ghost.style.cssText = 'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;';
        document.body.appendChild(ghost);
        el.classList.add(dragClass);
      }
      e2.preventDefault();
      ghost.style.transform = 'translate(' + (e2.clientX - startX) + 'px,' + (e2.clientY - startY) + 'px) rotate(1.2deg)';
      const under = document.elementFromPoint(e2.clientX, e2.clientY);
      const target = under && under.closest(targetSel);
      if (target !== overEl) { if (overEl) overEl.classList.remove(overClass); overEl = target; if (overEl) overEl.classList.add(overClass); }
    };
    const up = e2 => {
      if (e2.pointerId !== ev.pointerId) return;
      if (active && !overEl) console.warn('drag20: miss target', targetSel);
      if (active && overEl) onDrop(payload, overEl);
      stop();
    };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', stop, true);
  });
}
function wireLeadDnD20(box) {
  box.querySelectorAll('.leadcard20').forEach(card => {
    attachPointerDrag20(card, {
      targetSel: '[data-lead-stage], [data-lead-zone]',
      getPayload: () => {
        const row = leadRows20.find(c => c.id === card.dataset.leadId);
        return row ? { id: row.id, revision: row.revision ?? 0 } : null;
      },
      onDrop: async (drag, target) => {
        const stageTarget = target.dataset.leadStage, zoneTarget = target.dataset.leadZone;
        const body = stageTarget !== undefined ? { stage: stageTarget, zone: '', revision: drag.revision } : { zone: zoneTarget, revision: drag.revision };
        try {
          const res = await api('/api/leads/' + drag.id + '/board', { method: 'PATCH', body: JSON.stringify(body) });
          const row = leadRows20.find(c => c.id === drag.id);
          if (row) { row.board_stage = res.stage; row.board_zone = res.zone; row.revision = res.revision; }
          drawLeads20();
        } catch (error) { noticeError20(error); await refreshCrm20(); }
      },
    });
  });
}
async function editLeadStages20(focusName = null, addNew = false) {
  try {
    const board = await api('/api/lead-board');
    leadBoard20 = board;
  } catch { /* use cached */ }
  const custom = (leadBoard20.stages || []).filter(s => !s.fixed).map(s => s.name || s.key);
  openEditor('Этапы лидов', `<p class="muted20">Колонка «Новый/Неразобранное» фиксирована первой и не переименовывается. Каждый пользовательский этап — на отдельной строке; порядок строк задаёт порядок колонок. Пустые лиды не удаляются: если этап убрать, карточки вернутся в «Новый/Неразобранное».</p>
    <label>Пользовательские этапы<textarea id="lead-stages20" rows="8" maxlength="4000">${H20((custom.length ? custom : ['Целевой', 'В работе', 'На рассылку']).join('\n') + (addNew ? '\nНовый этап' : ''))}</textarea></label>
    <p class="muted20">Переименование этапа: измените строку целиком. Чтобы переименовать существующий этап, сначала сохраните список с новым названием.</p>`, async () => {
    const stages = val20('lead-stages20').split('\n').map(s => s.trim()).filter(Boolean);
    if (!stages.length) throw new Error('Оставьте хотя бы один этап');
    const res = await api('/api/lead-board/stages', { method: 'PUT', body: JSON.stringify({ stages }) });
    leadBoard20 = { ...leadBoard20, stages: res.stages };
    leadRows20 = leadRows20.map(r => stages.includes(leadStage20(r)) || !leadStage20(r) ? r : { ...r, board_stage: '' });
    notice('Этапы сохранены');
    if (crmTab20 === 'leads' && view === 'crm') refreshCrm20();
  });
  setTimeout(() => { const area = el20('lead-stages20'); if (area) { area.focus(); if (addNew) { area.selectionStart = area.selectionEnd = area.value.length; } } }, 0);
}

/* ------------------------------------------------------------------ clients: contacts & companies */
function clientsSort20(id, current, options) {
  return `<select id="${id}">${options.map(([k, v]) => `<option value="${k}" ${k === current ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
}
let contactsOrder20 = ls20.get('crm.contactsOrder', 'recent'), contactsQuery20 = '';
let companiesOrder20 = ls20.get('crm.companiesOrder', 'recent'), companiesQuery20 = '', companiesOwner20 = '', companiesOwnerUser20 = '';
let carriersQuery20 = '';

async function renderClients20(token) {
  const pane = crmPane20();
  if (!clientsOpen20) {
    pane.innerHTML = `<div class="clients20-head"><button type="button" class="reveal20" id="clients20-reveal" aria-expanded="false"><span class="arrow20">▾</span> Клиенты</button><span class="muted20">Нажмите на стрелку, чтобы раскрыть подвкладки «Контакты» и «Компании».</span></div>`;
    el20('clients20-reveal').onclick = () => { clientsOpen20 = true; ls20.set('crm.clientsOpen', true); renderClients20(++crmToken20); };
    return;
  }
  pane.innerHTML = `<div class="clients20-head">
      <button type="button" class="reveal20" id="clients20-reveal" aria-expanded="true"><span class="arrow20">▾</span> Клиенты</button>
    </div>
    <div class="subs20" id="clients20-subs">
      <button type="button" data-clientsub="contacts" class="${clientsSub20 === 'contacts' ? 'active20' : ''}">Контакты</button>
      <button type="button" data-clientsub="companies" class="${clientsSub20 === 'companies' ? 'active20' : ''}">Компании</button>
    </div>
    <div id="clients20-body"></div>`;
  el20('clients20-reveal').onclick = () => { clientsOpen20 = false; ls20.set('crm.clientsOpen', false); renderClients20(++crmToken20); };
  pane.querySelectorAll('[data-clientsub]').forEach(b => b.onclick = () => { clientsSub20 = b.dataset.clientsub; ls20.set('crm.clientsSub', clientsSub20); renderClients20(++crmToken20); });
  if (clientsSub20 === 'contacts') await drawContacts20(token); else await drawCompanies20(token);
}
async function drawContacts20(token) {
  const box = el20('clients20-body'); if (!box) return;
  box.innerHTML = `<div class="crm20-toolbar"><input id="contacts20-search" type="search" placeholder="Поиск контактов" value="${H20(contactsQuery20)}">${clientsSort20('contacts20-order', contactsOrder20, [['recent', 'Сначала новые'], ['name', 'По имени']])}<span class="grow"></span><button type="button" class="primary" id="contacts20-add">＋ Контакт</button></div><div class="crm20-empty">Загружаем контакты…</div>`;
  const load = async () => {
    const tokenNow = token ?? crmToken20;
    try {
      const data = await api('/api/crm/contacts?order=' + encodeURIComponent(contactsOrder20) + '&q=' + encodeURIComponent(contactsQuery20));
      if ((token ?? crmToken20) !== crmToken20 && token !== undefined && tokenNow !== crmToken20) return;
      const rows = data.contacts || [];
      const body = el20('clients20-body'); if (!body) return;
      body.querySelector('.crm20-empty')?.remove();
      let table = el20('contacts20-table');
      if (!rows.length) { if (table) table.remove(); if (!body.querySelector('.crm20-empty')) body.insertAdjacentHTML('beforeend', '<div class="crm20-empty">Контактов пока нет. Добавьте первый контакт вручную.</div>'); return; }
      const html = `<div class="panel table-scroll"><table class="crm20-table"><thead><tr><th>Контакт</th><th>Компания</th><th>Телефон</th><th>Почта</th><th>Создан</th><th>Действия</th></tr></thead><tbody>${rows.map(c => `<tr>
          <td><span class="cell20-main">${H20(c.name)}</span>${c.position ? `<span class="cell20-sub">${H20(c.position)}</span>` : ''}${c.note ? `<span class="cell20-sub">${H20(c.note)}</span>` : ''}</td>
          <td>${c.company_id ? `<button type="button" class="ds-link20" data-contact-company="${H20(c.company_id)}">${H20(c.company_name || 'Компания')}</button>` : `<span class="muted20">${H20(c.company_name || '—')}</span>`}</td>
          <td>${H20(c.phone || '—')}</td><td>${H20(c.email || '—')}</td><td>${esc(day20(c.created_at))}</td>
          <td><div class="row-actions20"><button type="button" data-contact-edit="${H20(c.id)}">Изменить</button><button type="button" class="danger20" data-contact-del="${H20(c.id)}">Удалить</button></div></td></tr>`).join('')}</tbody></table></div>`;
      if (!table) { table = document.createElement('div'); table.id = 'contacts20-table'; body.append(table); }
      table.innerHTML = html;
      table.querySelectorAll('[data-contact-company]').forEach(b => b.onclick = () => openCompany20(b.dataset.contactCompany));
      table.querySelectorAll('[data-contact-edit]').forEach(b => b.onclick = () => editContact20(rows.find(c => c.id === b.dataset.contactEdit), load));
      table.querySelectorAll('[data-contact-del]').forEach(b => b.onclick = async () => {
        if (!confirm('Удалить контакт?')) return;
        try { await api('/api/crm/contacts/' + b.dataset.contactDel, { method: 'DELETE' }); notice('Контакт удалён'); load(); } catch (error) { noticeError20(error); }
      });
    } catch (error) { const body = el20('clients20-body'); if (body) body.innerHTML = `<div class="crm20-empty">${H20(error.message)}</div>`; }
  };
  el20('contacts20-search').oninput = debounce20(e => { contactsQuery20 = e.target.value.trim(); load(); }, 220);
  el20('contacts20-order').onchange = e => { contactsOrder20 = e.target.value; ls20.set('crm.contactsOrder', contactsOrder20); load(); };
  el20('contacts20-add').onclick = () => editContact20(null, load);
  await load();
}
async function editContact20(contact, after) {
  let companies = [];
  try { companies = (await api('/api/crm/companies?order=name')).companies || []; } catch { /* optional */ }
  const c = contact || {};
  openEditor(contact ? 'Контакт' : 'Новый контакт', `<div class="form-grid">
      <label>Имя<input id="contact20-name" required maxlength="200" value="${H20(c.name || '')}"></label>
      <label>Должность<input id="contact20-position" maxlength="200" value="${H20(c.position || '')}"></label>
      <label>Телефон<input id="contact20-phone" maxlength="120" value="${H20(c.phone || '')}"></label>
      <label>Почта<input id="contact20-email" type="email" maxlength="300" value="${H20(c.email || '')}"></label>
    </div>
    <label>Компания<select id="contact20-company"><option value="">Без компании</option>${companies.map(co => `<option value="${H20(co.id)}" ${co.id === c.company_id ? 'selected' : ''}>${H20(co.name)}${co.inn ? ' · ' + H20(co.inn) : ''}</option>`).join('')}</select></label>
    <label>Заметка<textarea id="contact20-note" maxlength="3000">${H20(c.note || '')}</textarea></label>`, async () => {
    const body = { name: val20('contact20-name').trim(), position: val20('contact20-position').trim(), phone: val20('contact20-phone').trim(), email: val20('contact20-email').trim(), note: val20('contact20-note').trim(), company_id: val20('contact20-company') || null };
    if (!body.name) throw new Error('Укажите имя контакта');
    await api(contact ? '/api/crm/contacts/' + contact.id : '/api/crm/contacts', { method: contact ? 'PATCH' : 'POST', body: JSON.stringify(body) });
    notice('Контакт сохранён');
    if (after) setTimeout(after, 0);
  });
}
async function drawCompanies20(token) {
  const box = el20('clients20-body'); if (!box) return;
  const leader = ['manager', 'director'].includes(user?.role);
  if (companiesOwnerUser20 !== (user?.id || '')) { companiesOwnerUser20 = user?.id || ''; companiesOwner20 = ''; }
  box.innerHTML = `<div class="crm20-toolbar"><input id="companies20-search" type="search" placeholder="Поиск компаний: название, ИНН, дополнительно" value="${H20(companiesQuery20)}">${clientsSort20('companies20-order', companiesOrder20, [['recent', 'Сначала новые'], ['name', 'По названию'], ['deals', 'По числу сделок']])}<span id="companies20-owner-wrap"></span><span class="grow"></span><button type="button" class="primary" id="companies20-inn">＋ Найти по ИНН</button></div><div class="crm20-empty">Загружаем компании…</div>`;
  const renderOwnerFilter20 = owners => {
    const wrap = el20('companies20-owner-wrap'); if (!wrap) return;
    if (!leader) { wrap.innerHTML = ''; return; }
    const people = (owners || []).filter(p => p.id !== user.id);
    if (companiesOwner20 && companiesOwner20 !== 'mine' && !people.some(p => p.id === companiesOwner20)) companiesOwner20 = '';
    wrap.innerHTML = `<label class="owner-filter20"><span>Ответственный</span><select id="companies20-owner" aria-label="Фильтр по сотруднику"><option value="">${user.role === 'manager' ? 'Все сотрудники отдела' : 'Все сотрудники'}</option><option value="mine" ${companiesOwner20 === 'mine' ? 'selected' : ''}>Только мои клиенты</option>${people.map(p => `<option value="${H20(p.id)}" ${companiesOwner20 === p.id ? 'selected' : ''}>${H20([p.first_name, p.last_name].filter(Boolean).join(' '))} · ${H20(p.client_count ?? 0)}</option>`).join('')}</select></label>`;
    el20('companies20-owner').onchange = e => { companiesOwner20 = e.target.value; load(); };
  };
  const load = async () => {
    try {
      const ownerQuery = companiesOwner20 ? '&employee_id=' + encodeURIComponent(companiesOwner20 === 'mine' ? user.id : companiesOwner20) : '';
      const data = await api('/api/crm/companies?order=' + encodeURIComponent(companiesOrder20) + '&q=' + encodeURIComponent(companiesQuery20) + ownerQuery);
      if (token !== undefined && token !== null && token !== crmToken20) return;
      renderOwnerFilter20(data.owners || []);
      const rows = data.companies || [];
      const body = el20('clients20-body'); if (!body) return;
      let table = el20('companies20-table');
      body.querySelector('.crm20-empty')?.remove();
      if (!rows.length) { if (table) table.remove(); body.insertAdjacentHTML('beforeend', `<div class="crm20-empty">${leader && companiesOwner20 ? 'У выбранного сотрудника пока нет компаний в клиентской базе.' : 'Компаний пока нет. Компании появляются из лидов, взятых в работу.'}</div>`); return; }
      const html = `<div class="panel table-scroll"><table class="crm20-table"><thead><tr><th>Компания</th><th>Роль</th><th>Ответственный</th><th>Выручка</th><th>Создана</th><th>Сделок</th><th>Дополнительно о компании</th><th>Действия</th></tr></thead><tbody>${rows.map(co => `<tr>
          <td><span class="cell20-main">${H20(co.name)}</span>${co.inn ? `<span class="cell20-sub">ИНН ${H20(co.inn)}</span>` : ''}</td>
          <td><span class="pill20 ${co.role === 'carrier' ? 'orange' : co.role === 'intermediary' ? 'blue' : 'green'}">${H20(companyRoleLabel20(co.role))}</span></td>
          <td>${H20(co.owner || '—')}</td>
          <td>${co.revenue_rub != null && co.revenue_rub !== '' ? `<span class="cell20-main money20">${H20(rub20(co.revenue_rub))}</span>${co.financial_year ? `<span class="cell20-sub">${H20(co.financial_year)} · отчётность</span>` : ''}` : '<span class="muted20">Не опубликовано</span>'}</td>
          <td>${esc(day20(co.created_at))}</td><td>${H20(co.deal_count || 0)}</td>
          <td>${H20(co.extra_info || '—')}</td>
          <td><div class="row-actions20"><button type="button" data-company-card="${H20(co.id)}">Карточка</button><button type="button" data-company-edit="${H20(co.id)}">Изменить</button></div></td></tr>`).join('')}</tbody></table></div>`;
      if (!table) { table = document.createElement('div'); table.id = 'companies20-table'; body.append(table); }
      table.innerHTML = html;
      table.querySelectorAll('[data-company-card]').forEach(b => b.onclick = () => openCompany20(b.dataset.companyCard));
      table.querySelectorAll('[data-company-edit]').forEach(b => b.onclick = () => editCompanyProfile20(rows.find(co => co.id === b.dataset.companyEdit), load));
    } catch (error) { const body = el20('clients20-body'); if (body) body.innerHTML = `<div class="crm20-empty">${H20(error.message)}</div>`; }
  };
  el20('companies20-search').oninput = debounce20(e => { companiesQuery20 = e.target.value.trim(); load(); }, 220);
  el20('companies20-order').onchange = e => { companiesOrder20 = e.target.value; ls20.set('crm.companiesOrder', companiesOrder20); load(); };
  const innBtn = el20('companies20-inn'); if (innBtn) innBtn.onclick = () => openInnDialog20(load);
  await load();
}
function editCompanyProfile20(company, after) {
  if (!company) return;
  openEditor('Компания · ' + company.name, `<div class="prof20-grid">
      <div class="detail"><span>Название</span><strong>${H20(company.name)}</strong></div>
      <div class="detail"><span>ИНН</span><strong>${H20(company.inn || '—')}</strong></div>
      <div class="detail"><span>Ответственный</span><strong>${H20(company.owner || '—')}</strong></div>
      <div class="detail"><span>Дата создания</span><strong>${esc(day20(company.created_at))}</strong></div>
    </div>
    <label>Роль компании<select id="cp20-role">${companyRoleOptions20(company.role)}</select></label>
    <label>Дополнительно о компании<textarea id="cp20-extra" maxlength="5000" placeholder="Произвольная информация">${H20(company.extra_info || '')}</textarea></label>
    <p class="muted20">Остальные сведения подтягиваются автоматически из карточки компании и лидов.</p>`, async () => {
    await api('/api/crm/companies/' + company.id, { method: 'PATCH', body: JSON.stringify({ role: val20('cp20-role'), extra_info: val20('cp20-extra') }) });
    notice('Компания обновлена');
    if (after) setTimeout(after, 0);
  });
}

/* ------------------------------------------------------------------ carriers (CRM tab) */
async function renderCarriers20(token) {
  const pane = crmPane20();
  pane.innerHTML = `<div class="crm20-toolbar"><input id="carriers20-search" type="search" placeholder="Поиск перевозчиков: название, ИНН, контакты" value="${H20(carriersQuery20)}"><span class="grow"></span><button type="button" class="primary" id="carriers20-add">＋ Перевозчик</button></div><div class="crm20-empty">Загружаем перевозчиков…</div>`;
  const load = async () => {
    try {
      const data = await api('/api/carriers');
      if (token !== crmToken20) return;
      const rows = data.carriers || [];
      const body = crmPane20(); if (!body) return;
      const q = carriersQuery20.toLowerCase();
      const list = rows.filter(c => !q || [c.name, c.inn, c.contacts, c.phone, c.email, c.routes, c.description].join(' ').toLowerCase().includes(q));
      body.innerHTML = `<div class="crm20-toolbar"><input id="carriers20-search" type="search" placeholder="Поиск перевозчиков: название, ИНН, контакты" value="${H20(carriersQuery20)}"><span class="grow"></span><button type="button" class="primary" id="carriers20-add">＋ Перевозчик</button></div>
        ${list.length ? `<div class="panel table-scroll"><table class="crm20-table"><thead><tr><th>Перевозчик</th><th>Контакты</th><th>Маршруты</th><th>Описание</th><th>Действия</th></tr></thead><tbody>${list.map(c => `<tr>
          <td><span class="cell20-main">${H20(c.name)}</span>${c.inn ? `<span class="cell20-sub">ИНН ${H20(c.inn)}</span>` : ''}</td>
          <td>${H20([c.phone, c.email, c.contacts].filter(Boolean).join(' · ') || '—')}</td>
          <td>${H20(c.routes || '—')}</td><td>${H20(c.description || '—')}</td>
          <td><div class="row-actions20"><button type="button" data-carrier-edit="${H20(c.id)}">Изменить</button></div></td></tr>`).join('')}</tbody></table></div>` : '<div class="crm20-empty">Перевозчиков пока нет.</div>'}`;
      el20('carriers20-search').oninput = debounce20(e => { carriersQuery20 = e.target.value.trim(); load(); }, 200);
      el20('carriers20-add').onclick = () => editCarrier({});
      el20('crm20-pane').querySelectorAll('[data-carrier-edit]').forEach(b => b.onclick = () => editCarrier(rows.find(c => c.id === b.dataset.carrierEdit)));
    } catch (error) { const body = crmPane20(); if (body) body.innerHTML = `<div class="crm20-empty">${H20(error.message)}</div>`; }
  };
  el20('carriers20-add').onclick = () => editCarrier({});
  el20('carriers20-search').oninput = debounce20(e => { carriersQuery20 = e.target.value.trim(); load(); }, 200);
  await load();
}

/* ------------------------------------------------------------------ deals kanban */
let dealsRows20 = [], dealsQuery20 = '';
const dealStageLabel20 = stage => DEAL_STAGES20.find(s => s[0] === stage)?.[1] || stage || 'Черновики';
const dealRateGross20 = rate => rate && rate.gross != null ? rate.gross : null;
function dealCard20(d, draggable = true) {
  const det = d.details || {};
  const client = d.client || det.fixed_client || 'Клиент не указан';
  const carrier = d.carrier || det.fixed_carrier || 'Перевозчик не назначен';
  const clientGross = dealRateGross20(det.client_rate), carrierGross = dealRateGross20(det.carrier_rate);
  const delta = det.delta_gross ?? det.delta_net ?? (clientGross != null && carrierGross != null ? Number(clientGross) - Number(carrierGross) : null);
  const progress = Math.max(0, Math.min(100, Math.round((Number(d.step) || 0) / 12 * 100)));
  return `<div class="dealcard20" data-deal-id="${H20(d.id)}" data-deal-rev="${H20(d.revision ?? 0)}" draggable="false" data-deal-drag20="${draggable ? 'true' : 'false'}">
    <div class="dc-top"><span>№${H20(d.number ?? '—')}</span><span class="pill20 ${d.fixed_at ? 'green' : ''}">${d.fixed_at ? 'Зафиксирована' : 'Черновик'}</span></div>
    <h4>${H20(d.title || 'Сделка без названия')}</h4>
    <div class="dc-party">${H20(client)} → ${H20(carrier)}</div>
    ${(det.origin || det.destination) ? `<div class="dc-party">${H20(det.origin || '—')} → ${H20(det.destination || '—')}</div>` : ''}
    <div class="dc-money"><span>Клиент: <b>${H20(rub20(clientGross))}</b></span><span>Перевозчик: <b>${H20(rub20(carrierGross))}</b></span>${delta != null ? `<span>Дельта: <b>${H20(rub20(delta))}</b></span>` : ''}</div>
    <div class="dc-step">Шаг ${H20(d.step || 0)} из 12${d.archived_at ? ' · в архиве ' + esc(day20(d.archived_at)) : d.closed_at ? ' · закрыта ' + esc(day20(d.closed_at)) : ''}</div>
    <div class="dc-bar20"><span style="width:${progress}%"></span></div>
  </div>`;
}
async function renderDeals20(token) {
  const pane = crmPane20();
  pane.innerHTML = `<div class="crm20-toolbar">
      <input id="deals20-search" type="search" placeholder="Поиск сделок: номер, клиент, маршрут, машина" value="${H20(dealsQuery20)}">
      <span class="grow"></span><button type="button" id="deals20-refresh">Обновить</button><button type="button" class="primary" id="deals20-new">＋ Сделка</button>
    </div>
    <p class="hw-note20">Сделка ведётся строго по 12 шагам. Перетаскивайте карточки между этапами; в архив сделка попадает только после выполнения всех 12 шагов. Нажмите на карточку, чтобы открыть шаги, документы и условия.</p>
    <div id="deals20-board" class="deals20-board"><div class="crm20-empty grow">Загружаем сделки…</div></div>`;
  el20('deals20-new').onclick = () => openDealCreate20();
  el20('deals20-refresh').onclick = () => refreshCrm20();
  el20('deals20-search').oninput = debounce20(e => { dealsQuery20 = e.target.value.trim(); drawDeals20(); }, 180);
  const data = await api('/api/deals');
  if (token !== crmToken20 || view !== 'crm' || crmTab20 !== 'deals') return;
  dealsRows20 = data.deals || [];
  drawDeals20();
}
function drawDeals20() {
  const board = el20('deals20-board'); if (!board) return;
  const q = dealsQuery20.toLowerCase();
  const list = dealsRows20.filter(d => !q || [d.number, d.title, d.client, d.carrier, d.details?.origin, d.details?.destination, d.details?.truck, d.details?.trailer, d.owner].join(' ').toLowerCase().includes(q));
  board.innerHTML = DEAL_VISIBLE_STAGES20.map(stage => {
    const cards = list.filter(d => (d.stage || 'draft') === stage);
    const cls = stage === 'closed' ? ' arch20' : stage === 'cancelled' ? ' canc20' : '';
    return `<div class="dealcol20${cls}" data-deal-stage="${stage}">
      <div class="dealcol20-head">${esc(dealStageLabel20(stage))}<span>${cards.length}</span></div>
      <div class="dealcol20-cards">${cards.map(d => dealCard20(d, stage !== 'closed')).join('')}</div>
    </div>`;
  }).join('');
  wireDealDnD20(board);
  board.querySelectorAll('.dealcard20').forEach(card => card.addEventListener('click', () => { if (card.dataset.suppressClick20) return; openDeal20(card.dataset.dealId); }));
}
function wireDealDnD20(board) {
  board.querySelectorAll('.dealcard20[data-deal-drag20="true"]').forEach(card => {
    attachPointerDrag20(card, {
      targetSel: '[data-deal-stage]',
      getPayload: () => {
        const d = dealsRows20.find(x => x.id === card.dataset.dealId);
        return d ? { id: d.id, revision: d.revision ?? 0, stage: d.stage || 'draft' } : null;
      },
      onDrop: async (drag, col) => {
        const target = col.dataset.dealStage;
        if (target === drag.stage) return;
        try {
          if (target === 'closed') await api('/api/deals/' + drag.id + '/archive', { method: 'POST', body: '{}' });
          else await api('/api/deals/' + drag.id, { method: 'PATCH', body: JSON.stringify({ stage: target, revision: drag.revision }) });
          await refreshCrm20();
        } catch (error) { noticeError20(error); await refreshCrm20(); }
      },
    });
  });
}
async function openDealCreate20(prefill = {}) {
  try {
    const [clientsData, carriersData] = await Promise.all([api('/api/deals/clients?q=' + encodeURIComponent(prefill.company_name || '')), api('/api/carriers')]);
    const clients = clientsData.clients || [];
    const carriers = carriersData.carriers || [];
    const selectedClient = prefill.company_id || '';
    const hasClient = clients.some(c => c.id === selectedClient);
    openEditor('Новая сделка', `<p class="muted20">Укажите клиента и перевозчика. Документы перевозчика подтянутся автоматически при открытии шагов сделки; ставки, маршрут и дельту можно заполнить сразу или в карточке сделки.</p>
      <label>Клиент<select id="dc20-client" required><option value="">Выберите клиента</option>${hasClient ? '' : (prefill.company_id ? `<option value="${H20(prefill.company_id)}" selected>${H20(prefill.company_name || 'Выбранный клиент')}</option>` : '')}${clients.map(c => `<option value="${H20(c.id)}" ${c.id === selectedClient ? 'selected' : ''}>${H20(c.name)}${c.inn ? ' · ' + H20(c.inn) : ''}</option>`).join('')}</select></label>
      <label>Название сделки<input id="dc20-title" maxlength="160" required placeholder="Например: Москва — Казань, тент 20 т" value="${H20(prefill.title || '')}"></label>
      <label>Перевозчик<select id="dc20-carrier"><option value="">Назначить позже</option>${carriers.map(c => `<option value="${H20(c.id)}">${H20(c.name)}${c.inn ? ' · ' + H20(c.inn) : ''}</option>`).join('')}</select></label>
      <p class="muted20">Если выбрать перевозчика сейчас, он будет привязан к сделке по ИНН (с автоматической проверкой).</p>`, async () => {
      const companyId = val20('dc20-client'), title = val20('dc20-title').trim(), carrierId = val20('dc20-carrier');
      if (!companyId) throw new Error('Выберите клиента');
      if (!title) throw new Error('Укажите название сделки');
      const id = uuid20();
      const created = await api('/api/deals', { method: 'POST', body: JSON.stringify({ id, company_id: companyId, title }) });
      let carrierError = '';
      if (carrierId) {
        const carrier = carriers.find(c => c.id === carrierId);
        try {
          if (!carrier?.inn) throw new Error('У перевозчика не указан ИНН');
          const fresh = await api('/api/deals/' + created.id);
          await api('/api/deals/' + created.id + '/carrier', { method: 'POST', body: JSON.stringify({ inn: carrier.inn, revision: fresh.revision }) });
        } catch (error) { carrierError = error.message; }
      }
      return async () => {
        if (carrierError) notice('Сделка создана, но перевозчик не привязан: ' + carrierError, true);
        if (typeof refreshCrm20 === 'function' && view === 'crm') await refreshCrm20();
        await openDeal20(created.id);
      };
    });
  } catch (error) { noticeError20(error); }
}

/* ------------------------------------------------------------------ deal dialog: 12 steps */
const KIND_LABELS20 = { passport: 'Паспорт', license: 'Водительское удостоверение', sts_truck: 'СТС тягача', sts_trailer: 'СТС прицепа', sts: 'СТС', pts_truck: 'ПТС тягача', pts_trailer: 'ПТС прицепа', pts: 'ПТС', carrier_card: 'Карточка компании', power: 'Доверенность', power_tlk: 'Доверенность ТЛК', contract: 'Договор', client_contract: 'Договор клиента', closing: 'Закрывающий документ', adr: 'ДОПОГ', unknown: 'Вид не определён' };
let dealMailAccounts20 = [], dealClientEmails20 = [], dealCarriers20 = [], dealCarrierEmail20 = '';
let conditionsOpen20 = false, lastPreferredStep20 = null, dealMailNotice20 = '';

const dealDialog20 = document.createElement('dialog');
dealDialog20.id = 'deal20-dialog'; dealDialog20.className = 'deal20-dialog';
document.body.append(dealDialog20);
dealDialog20.addEventListener('cancel', e => { e.preventDefault(); closeDeal20(); });

async function openDeal20(id, step = null) {
  if (!id) return;
  currentDealId20 = id; lastPreferredStep20 = step; conditionsOpen20 = false; dealMailNotice20 = '';
  dealDialog20.innerHTML = `<div class="deal20-form"><div class="deal20-head"><div><span class="eyebrow">СДЕЛКА</span><h2>Загружаем сделку…</h2></div><button type="button" class="deal20-close" id="deal20-x">×</button></div><div class="deal20-step"><p class="muted20">Загружаем шаги и документы…</p></div></div>`;
  if (!dealDialog20.open) dealDialog20.showModal();
  dialogOpen = true;
  el20('deal20-x').onclick = closeDeal20;
  try {
    const [deal, steps, accounts, carriers] = await Promise.all([
      api('/api/deals/' + id),
      api('/api/deals/' + id + '/steps'),
      api('/api/mail/accounts').catch(() => ({ accounts: [] })),
      api('/api/carriers').catch(() => ({ carriers: [] }))
    ]);
    if (currentDealId20 !== id) return;
    currentDeal20 = deal; currentSteps20 = steps;
    dealMailAccounts20 = accounts.accounts || []; dealCarriers20 = carriers.carriers || [];
    dealClientEmails20 = []; dealCarrierEmail20 = deal.carrier_email || '';
    try {
      const comp = await api('/api/companies/' + deal.company_id).catch(() => null);
      if (comp) dealClientEmails20 = (comp.emails || []).filter(Boolean);
    } catch { /* optional */ }
    const carrier = dealCarriers20.find(c => c.id === deal.carrier_id);
    if (carrier) { dealCarrierEmail20 = carrier.email || carrier.contacts || ''; if (carrier.email) dealCarrierEmail20 = carrier.email; }
    if (!dealCarrierEmail20 && deal.carrier_email) dealCarrierEmail20 = deal.carrier_email;
    selectedStep20 = step || (currentDeal20 && steps.first_incomplete) || 1;
    if (selectedStep20 < 1 || selectedStep20 > 12) selectedStep20 = 1;
    renderDealDialog20();
  } catch (error) { closeDeal20(); noticeError20(error); }
}
function closeDeal20() {
  if (dealDialog20.open) dealDialog20.close();
  currentDealId20 = null; currentDeal20 = null; currentSteps20 = null; conditionsOpen20 = false; dealMailNotice20 = '';
  dialogOpen = !!el20('editor')?.open;
  if (view === 'crm' && crmTab20 === 'deals') refreshCrm20().catch(() => {});
}
async function reloadDeal20() {
  const id = currentDealId20; if (!id) return;
  const [deal, steps] = await Promise.all([api('/api/deals/' + id), api('/api/deals/' + id + '/steps')]);
  if (currentDealId20 !== id) return;
  currentDeal20 = deal; currentSteps20 = steps;
  renderDealDialog20();
}
function dealRateText20(rate) { return rate && rate.gross != null ? rub20(rate.gross) : '—'; }
function dealStep20(n) { return (currentSteps20?.steps || []).find(s => Number(s.step) === Number(n)) || { step: n, name: STEP_HINTS20[n], status: 'pending', visibility: 'private', note: '', mine: true, revision: 0, documents: [] }; }
function dealStepStateLabel20(s, n) {
  if (s.hidden) return 'приватный';
  if (s.status === 'completed') return 'выполнен';
  if (s.status === 'skipped') return 'пропущен · создана задача';
  return currentSteps20?.first_incomplete === n ? 'текущий шаг' : 'ожидает';
}
function renderDealDialog20() {
  const d = currentDeal20, payload = currentSteps20;
  if (!d || !payload) return;
  const det = d.details || {};
  const steps = payload.steps || [];
  const stage = d.stage || 'draft';
  const stageOptions = DEAL_STAGES20.map(([k, v]) => `<option value="${k}" ${k === stage ? 'selected' : ''} ${k === 'closed' ? 'disabled' : ''}>${v}</option>`).join('');
  const delta = det.delta_gross ?? det.delta_net ?? ((det.client_rate?.gross != null && det.carrier_rate?.gross != null) ? Number(det.client_rate.gross) - Number(det.carrier_rate.gross) : null);
  const stepButtons = steps.map(s => {
    const n = Number(s.step), cls = [s.status === 'completed' ? 'done20' : s.status === 'skipped' ? 'skip20' : '', n === selectedStep20 ? 'active20' : '', payload.first_incomplete === n && s.status !== 'completed' ? 'cur20' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="dstep20 ${cls}" data-deal-step="${n}">
      <span class="num20">${s.status === 'completed' ? '✓' : s.status === 'skipped' ? '↷' : n}</span>
      <span class="ds-name20">${H20(s.name || STEP_HINTS20[n])}<span class="ds-state20">${esc(dealStepStateLabel20(s, n))}</span></span>
      ${s.hidden ? '<span class="lock20" title="Приватный шаг другого автора">🔒</span>' : ''}
    </button>`;
  }).join('');
  dealDialog20.innerHTML = `<div class="deal20-form">
    <div class="deal20-head">
      <div><span class="eyebrow">СДЕЛКА №${H20(d.number ?? '—')} · ${esc(dealStageLabel20(stage))}</span><h2>${H20(d.title || 'Сделка')}</h2></div>
      <div class="deal20-stage">
        <span class="pill20 ${d.archived_at ? '' : d.fixed_at ? 'green' : 'orange'}">${d.archived_at ? 'В архиве' : d.fixed_at ? 'Условия зафиксированы' : 'Условия не зафиксированы'}</span>
        <label>Этап<select id="deal20-stage">${stageOptions}</select></label>
        <button type="button" class="deal20-close" id="deal20-x" title="Закрыть">×</button>
      </div>
    </div>
    <div class="deal20-summary">
      <div class="ds-item20"><span>Клиент</span><button type="button" class="ds-link20" data-deal-company="${H20(d.company_id || '')}">${H20(d.client || det.fixed_client || '—')}</button><small>${H20(d.client_inn || det.fixed_client_inn || '')}</small></div>
      <div class="ds-item20"><span>Перевозчик</span>${d.carrier_id ? `<button type="button" class="ds-link20" data-deal-carrier="${H20(d.carrier_id)}">${H20(d.carrier || det.fixed_carrier || 'Перевозчик')}</button>` : '<strong>Не назначен</strong>'}<small>${H20(d.carrier_inn || det.fixed_carrier_inn || '')}</small></div>
      <div class="ds-item20"><span>Маршрут</span><strong>${H20(det.origin || '—')} → ${H20(det.destination || '—')}</strong><small>${det.load_on ? 'Погрузка: ' + esc(day20(det.load_on)) + (det.load_time ? ' ' + H20(det.load_time) : '') : H20(det.cargo || '')}</small></div>
      <div class="ds-item20"><span>Ставка клиенту</span><strong>${H20(dealRateText20(det.client_rate))}</strong><small>${det.client_rate?.mode ? H20(RATE_MODES20.find(m => m[0] === det.client_rate.mode)?.[1] || det.client_rate.mode) : ''}</small></div>
      <div class="ds-item20"><span>Ставка перевозчику</span><strong>${H20(dealRateText20(det.carrier_rate))}</strong><small>${det.carrier_rate?.mode ? H20(RATE_MODES20.find(m => m[0] === det.carrier_rate.mode)?.[1] || det.carrier_rate.mode) : ''}</small></div>
      <div class="ds-item20"><span>Дельта</span><strong>${H20(delta != null ? rub20(delta) : '—')}</strong></div>
      <div class="ds-item20"><span>Открыта</span><strong>${esc(dt20(d.opened_at || d.created_at))}</strong></div>
      <div class="ds-item20"><span>Зафиксирована</span><strong>${esc(dt20(d.fixed_at))}</strong></div>
      <div class="ds-item20"><span>Закрыта</span><strong>${esc(d.closed_at ? dt20(d.closed_at) : '—')}</strong><small>${d.archived_at ? 'Архив: ' + esc(dt20(d.archived_at)) : ''}</small></div>
      <div class="ds-item20"><span>Ответственный</span><strong>${H20(d.owner || '—')}</strong></div>
    </div>
    <div class="deal20-main">
      <aside class="deal20-steps" aria-label="Шаги сделки">
        <div class="hw-note20" style="margin:4px 6px 6px">Выполнено: ${steps.filter(s => s.status === 'completed').length} из 12 · пропущено: ${steps.filter(s => s.status === 'skipped').length}</div>
        ${stepButtons}
      </aside>
      <section class="deal20-step" id="deal20-step-panel">${conditionsOpen20 ? conditionsPanel20(d) : stepPanel20(selectedStep20)}</section>
    </div>
    <div class="deal20-foot">
      <span class="foot-info20">${payload.all_completed ? 'Все 12 шагов выполнены — сделку можно закрыть в архив.' : 'Закрыть сделку в архив можно только после выполнения всех 12 шагов.'}</span>
      <button type="button" id="deal20-conditions">${conditionsOpen20 ? '← К шагам' : '✎ Условия и ставки'}</button>
      <button type="button" id="deal20-refresh">Обновить</button>
      <button type="button" id="deal20-archive" class="${payload.all_completed ? 'primary' : ''}" ${d.archived_at ? 'disabled' : ''}>${d.archived_at ? 'В архиве' : 'Закрыть сделку в архив'}</button>
    </div>
  </div>`;
  wireDealDialog20();
}
function wireDealDialog20() {
  el20('deal20-x').onclick = closeDeal20;
  dealDialog20.querySelectorAll('[data-deal-step]').forEach(b => b.onclick = () => { selectedStep20 = Number(b.dataset.dealStep); conditionsOpen20 = false; dealMailNotice20 = ''; renderDealDialog20(); });
  el20('deal20-stage').onchange = async e => {
    const id = currentDealId20, target = e.target.value; if (!id) return;
    try {
      const updated = await api('/api/deals/' + id, { method: 'PATCH', body: JSON.stringify({ stage: target, revision: currentDeal20.revision }) });
      currentDeal20 = updated; await reloadDeal20(); notice('Этап сделки обновлён');
    } catch (error) { noticeError20(error); await reloadDeal20().catch(() => {}); }
  };
  el20('deal20-conditions').onclick = () => { conditionsOpen20 = !conditionsOpen20; renderDealDialog20(); };
  el20('deal20-refresh').onclick = () => reloadDeal20().catch(noticeError20);
  el20('deal20-archive').onclick = async () => {
    const id = currentDealId20; if (!id) return;
    if (!currentSteps20?.all_completed && !confirm('Не все шаги выполнены. Сервер не позволит закрыть сделку, пока каждый из 12 шагов не выполнен. Попробовать закрыть?')) return;
    try { await api('/api/deals/' + id + '/archive', { method: 'POST', body: '{}' }); notice('Сделка закрыта и перемещена в архив'); closeDeal20(); }
    catch (error) { noticeError20(error); }
  };
  const companyBtn = dealDialog20.querySelector('[data-deal-company]');
  if (companyBtn) companyBtn.onclick = () => { const cid = companyBtn.dataset.dealCompany; if (!cid) return; closeDeal20(); openCompany20(cid); };
  const carrierBtn = dealDialog20.querySelector('[data-deal-carrier]');
  if (carrierBtn) carrierBtn.onclick = () => { const cid = carrierBtn.dataset.dealCarrier; if (!cid) return; closeDeal20(); openCarrier20(cid); };
  if (conditionsOpen20) wireConditions20(); else wireStepPanel20();
}
function rateFields20(key, label, rate) {
  const r = rate && typeof rate === 'object' ? rate : {};
  return `<fieldset class="deal-rate"><legend>${esc(label)}</legend>
    <label>Сумма, ₽<input id="d20-${key}-amount" inputmode="decimal" value="${H20(r.amount ?? '')}" placeholder="0"></label>
    <label>НДС<select id="d20-${key}-mode">${RATE_MODES20.map(([k, v]) => `<option value="${k}" ${(r.mode || 'without') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label>Ставка<select id="d20-${key}-rate">${RATE_VALUES20.map(n => `<option value="${n}" ${String(n) === String(r.rate ?? 22) ? 'selected' : ''}>${n}%</option>`).join('')}</select></label>
    <small>К оплате: <strong>${H20(dealRateText20(r))}</strong></small></fieldset>`;
}
function conditionsPanel20(d) {
  const det = d.details || {};
  const closed = !!d.archived_at;
  const currentCarrier = dealCarriers20.find(c => c.id === d.carrier_id);
  return `<h3>Условия и ставки сделки</h3>
    <p class="deal20-hint">После фиксации ставка клиенту, ставка перевозчику, дельта, маршрут и время открытия/закрытия фиксируются жёстко. До фиксации условия можно менять.</p>
    ${d.fixed_at ? '<div class="ok20">Условия зафиксированы ' + esc(dt20(d.fixed_at)) + '. Изменение условий доступно только через согласование (кнопка сохранения заблокирована).</div>' : ''}
    <div class="form-grid">
      <label>Откуда<input id="d20-origin" maxlength="200" value="${H20(det.origin || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Куда<input id="d20-destination" maxlength="200" value="${H20(det.destination || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Груз<input id="d20-cargo" maxlength="500" value="${H20(det.cargo || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Дата погрузки<input id="d20-load-on" type="date" value="${H20(det.load_on || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Время погрузки<input id="d20-load-time" type="time" value="${H20(det.load_time || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Водитель<input id="d20-driver" maxlength="160" value="${H20(det.driver || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Телефон водителя<input id="d20-driver-phone" maxlength="40" value="${H20(det.driver_phone || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Тягач / машина<input id="d20-truck" maxlength="25" value="${H20(det.truck || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Прицеп<input id="d20-trailer" maxlength="25" value="${H20(det.trailer || '')}" ${closed ? 'disabled' : ''}></label>
      <label>Перевозчик<select id="d20-carrier" ${closed ? 'disabled' : ''}><option value="">Не назначен</option>${dealCarriers20.map(c => `<option value="${H20(c.id)}" ${c.id === d.carrier_id ? 'selected' : ''}>${H20(c.name)}${c.inn ? ' · ' + H20(c.inn) : ''}</option>`).join('')}${currentCarrier ? '' : d.carrier_id ? `<option value="${H20(d.carrier_id)}" selected>${H20(d.carrier || 'Текущий перевозчик')}</option>` : ''}</select></label>
    </div>
    <div class="deal-grid" style="margin-top:10px">${rateFields20('client', 'Ставка клиенту', det.client_rate)}${rateFields20('carrier', 'Ставка перевозчику', det.carrier_rate)}</div>
    <label class="step20-note-label">Примечание к условиям<textarea id="d20-note-cond" maxlength="3000">${H20(det.note || '')}</textarea></label>
    <div class="step20-actions">
      <button type="button" id="d20-cond-save" ${closed ? 'disabled' : ''}>Сохранить условия</button>
      <button type="button" id="d20-fix" class="primary" ${closed || d.fixed_at ? 'disabled' : ''}>Зафиксировать условия</button>
      <span id="d20-cond-status" class="muted20"></span>
    </div>`;
}

function allDocs20() {
  const seen = new Set(), out = [];
  for (const s of currentSteps20?.steps || []) for (const doc of s.documents || []) if (!seen.has(doc.id)) { seen.add(doc.id); out.push(doc); }
  return out;
}
function stepAiSummary20(step) {
  const docs = step.documents || [];
  if (!docs.length) return `<div class="ai-warn20">Документы перевозчика ещё не загружены. Загрузите ВУ, СТС, паспорт, ДОПОГ при наличии и ВНЖ — ИИ-агент распознает их автоматически и покажет сводку.</div>`;
  const lines = docs.map(doc => {
    const e = doc.extracted || {};
    const found = [e.driver && `водитель: ${e.driver}`, e.plate && `госномер: ${e.plate}`, e.driver_phone && `телефон: ${e.driver_phone}`].filter(Boolean).join('; ');
    return `<div class="prof20-mail-item"><strong>${H20(doc.name)}</strong><small>${H20(KIND_LABELS20[doc.kind] || doc.kind || 'вид не определён')}${doc.status === 'filed' ? ' · проверено' : ''}${found ? ' · ' + H20(found) : ''}</small>${doc.question ? `<div class="doc-q20">${H20(doc.question)}</div>` : ''}</div>`;
  }).join('');
  const have = new Set(docs.map(d => d.kind));
  const missing = [];
  if (!have.has('license')) missing.push('ВУ');
  if (!have.has('sts_truck') && !have.has('sts') && !have.has('pts_truck')) missing.push('СТС');
  if (!have.has('passport')) missing.push('паспорт');
  if (!have.has('adr')) missing.push('ДОПОГ (при наличии)');
  if (!have.has('power') && !have.has('power_tlk') && !docs.some(d => /внж|вид на жительство/i.test(d.name || ''))) missing.push('ВНЖ (при наличии)');
  return `<div class="prof20-section" style="margin-top:0;padding-top:0;border-top:0">
    <h3>Сводка ИИ-агента по документам перевозчика</h3>${lines}
    <p class="hw-note20">Проверьте вручную спорные и недостающие данные: сверьте ФИО водителя, госномер, сроки действия и комплект документов.</p>
    ${missing.length ? `<div class="warn20">Проверьте вручную: не распознаны или отсутствуют — ${H20(missing.join(', '))}.</div>` : ''}
    <div class="ai-warn20">ИИ может ошибаться. Распознанные данные носят справочный характер — обязательно перепроверьте документы вручную.</div>
  </div>`;
}
function stepMailTemplate20(n, d) {
  const det = d.details || {};
  const recipient = n === 4 ? (d.client || 'клиент') : (d.carrier || 'перевозчик');
  const subject = `Договор-заявка №${d.number ?? ''} — ${recipient}`;
  const rate = n === 4 ? dealRateText20(det.client_rate) : dealRateText20(det.carrier_rate);
  const lines = [
    'Здравствуйте!', '',
    `Направляем подписанную договор-заявку №${d.number ?? ''} по маршруту ${det.origin || '—'} — ${det.destination || '—'}.`,
    det.cargo ? `Груз: ${det.cargo}.` : '',
    det.load_on ? `Дата погрузки: ${String(det.load_on).slice(0, 10).split('-').reverse().join('.')}${det.load_time ? ' ' + det.load_time : ''}.` : '',
    `Стороны: заказчик — ${d.client || '—'}, перевозчик — ${d.carrier || '—'}.`,
    rate !== '—' ? `Ставка: ${rate}.` : '',
    '', 'Пожалуйста, проверьте данные и сообщите о готовности.', '', 'С уважением,', [user?.first_name, user?.last_name].filter(Boolean).join(' ') || 'NexSearch'
  ];
  return { subject, text: lines.filter(v => v !== undefined).join('\n').replace(/\n{3,}/g, '\n\n') };
}
function stepMailMarkup20(n, d) {
  const tpl = stepMailTemplate20(n, d);
  const toDefault = n === 4 ? dealClientEmails20.join(', ') : (dealCarrierEmail20 || '');
  const accounts = dealMailAccounts20;
  const accountOptions = accounts.map(a => `<option value="${H20(a.id)}">${H20(a.label || a.email || a.login || 'Ящик')}${a.email && a.label ? ' · ' + H20(a.email) : ''}</option>`).join('');
  const docs = allDocs20();
  const attachHtml = docs.length ? `<div class="step20-mail"><label>Вложения к письму</label>${docs.map(doc => {
    const checked = ['contract', 'client_contract'].includes(doc.kind) || Number(doc.step) === 3 || Number(doc.step) === n;
    return `<label class="check20"><input type="checkbox" data-mail-attach="${H20(doc.id)}" ${checked ? 'checked' : ''}> ${H20(doc.name)} <span class="muted20">(${H20(KIND_LABELS20[doc.kind] || doc.kind || 'документ')}, ${esc(bytes20(doc.size_bytes))})</span></label>`;
  }).join('')}</div>` : '<p class="hw-note20">В сделке пока нет документов для вложения — прикрепите договор-заявку в шаге.</p>';
  return `<div class="step20-mail">
    ${accounts.length ? '' : '<div class="warn20">Нет подключённого почтового ящика. Подключите почту в разделе «Почта», затем вернитесь к отправке.</div>'}
    ${toDefault ? '' : `<div class="warn20">Адрес получателя не найден автоматически. Введите адрес вручную и проверьте его перед отправкой.</div>`}
    <div class="warn20" id="deal20-mail-warn">⚠ Внимательно проверьте адресата перед отправкой: <strong>${H20(toDefault || 'адрес не указан')}</strong>. Письмо нельзя отозвать после отправки.</div>
    ${accounts.length ? `<label>Отправить из ящика<select id="deal20-mail-account">${accountOptions}</select></label>` : ''}
    <label>Кому<input id="deal20-mail-to" type="text" value="${H20(toDefault)}" placeholder="name@company.ru, второй@company.ru"></label>
    <label>Тема<input id="deal20-mail-subject" maxlength="500" value="${H20(tpl.subject)}"></label>
    <label>Текст письма (можно редактировать)<textarea id="deal20-mail-text" maxlength="200000">${H20(tpl.text)}</textarea></label>
  </div>
  ${attachHtml}
  <div class="step20-actions"><button type="button" id="deal20-mail-send" class="primary" ${accounts.length ? '' : 'disabled'}>Отправить письмо</button><span id="deal20-mail-status" class="muted20">${H20(dealMailNotice20)}</span></div>`;
}
function stepDocsMarkup20(n, step) {
  const docs = step.documents || [];
  return `<div class="step20-docs">
    <h4>Документы шага · ${docs.length}</h4>
    ${docs.map(doc => `<div class="step20-doc" data-doc-id="${H20(doc.id)}">
      <span class="doc-ico20" aria-hidden="true">${doc.mime === 'application/pdf' ? '📄' : '🖼'}</span>
      <div class="doc-main20">
        <strong>${H20(doc.name)}</strong>
        <small>${H20(KIND_LABELS20[doc.kind] || doc.kind || 'вид не определён')} · ${esc(bytes20(doc.size_bytes))} · ${doc.visibility === 'public' ? 'публичный' : 'приватный'} · ${esc(dt20(doc.created_at))}${doc.status === 'filed' ? ' · проверено' : doc.status === 'extracted' ? ' · распознано ИИ' : doc.status === 'review' ? ' · нужно проверить' : ''}</small>
        ${doc.question ? `<div class="doc-q20">${H20(doc.question)}</div>` : ''}
      </div>
      <div class="doc-actions20">
        <button type="button" data-doc-open="${H20(doc.id)}">Открыть</button>
        <button type="button" data-doc-analyze="${H20(doc.id)}">Распознать ИИ</button>
      </div>
    </div>`).join('') || '<p class="muted20">К этому шагу документы ещё не прикреплены.</p>'}
    <div class="step20-upload">
      <input type="file" id="deal20-files" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">
      <button type="button" id="deal20-upload">Прикрепить документ</button>
      <span class="muted20">PDF, JPEG, PNG · до 3,5 МБ · видимость берётся из переключателя шага</span>
    </div>
  </div>`;
}
function stepPanel20(n) {
  const d = currentDeal20, payload = currentSteps20, step = dealStep20(n);
  const name = step.name || STEP_HINTS20[n];
  if (step.hidden) {
    return `<h3>Шаг ${n}. ${H20(name)}</h3><p class="deal20-hint">🔒 Приватный шаг другого автора. Дополнительная информация и документы этого шага доступны только автору.</p>`;
  }
  const earlierPending = (payload.steps || []).some(x => Number(x.step) < n && x.status === 'pending');
  const canManage = payload.can_manage !== false;
  const locked = !!d.archived_at;
  const sbBlocked = n === 2 && !payload.can_sb_check && step.status !== 'completed';
  let extra = '';
  if (n === 1) extra = stepAiSummary20(step);
  else if (n === 2) extra = payload.can_sb_check ? `<div class="ok20">У вас есть право проверки СБ ТЛК. Проведите проверку и зафиксируйте результат в заметке шага.</div>` : `<div class="warn20">У вас нет права проверки СБ ТЛК. Для нового клиента шаг необязателен; отметка о выполнении доступна только сотруднику с соответствующим правом.</div>`;
  else if (n === 3 || n === 8) {
    const label = n === 3 ? 'Отправить на подпись рук. отдела' : 'Отправить ЭЗЗ на подписание рук. отдела';
    extra = `<div class="step20-actions" style="margin-top:4px"><button type="button" id="deal20-notify" class="primary" ${locked ? 'disabled' : ''}>${label}</button>${step.notified_at ? `<span class="pill20 green">Уведомление отправлено ${esc(dt20(step.notified_at))}</span>` : '<span class="muted20">Руководитель отдела и генеральный директор получат уведомление в системе.</span>'}</div>`;
  } else if (n === 4 || n === 5) {
    extra = stepMailMarkup20(n, d);
  } else if (n === 6) {
    extra = `<p class="deal20-hint">Напоминание: получите поручение экспедитора от клиента и зафиксируйте его в заметке или документом шага.</p>`;
  } else if (n === 7 || n === 9 || n === 10 || n === 11 || n === 12) {
    extra = `<p class="deal20-hint">Приложите подтверждающий документ шага (если требуется) и отметьте шаг выполненным после фактического подписания/выгрузки.</p>`;
  }
  const visPublic = step.visibility === 'public';
  const visDisabled = step.mine === false || locked;
  return `<h3>Шаг ${n} из 12. ${H20(name)}</h3>
    <p class="deal20-hint">${H20(STEP_HINTS20[n] || '')}</p>
    ${extra}
    <label class="step20-note-label">Дополнительная информация по шагу
      <textarea id="deal20-note" maxlength="5000" ${locked ? 'disabled' : ''} placeholder="Внесите данные шага, результаты проверки, комментарии…">${H20(step.note || '')}</textarea>
    </label>
    <div class="step20-actions" style="margin-top:10px">
      <label class="switch20" title="Видимость шага"><input type="checkbox" id="deal20-vis" ${visPublic ? 'checked' : ''} ${visDisabled ? 'disabled' : ''}><i></i></label>
      <span class="muted20">${visPublic ? 'Публичная — видна руководителю отдела и генеральному директору.' : 'Приватная — видна только автору.'}${step.mine === false ? ' Видимость может менять только автор.' : ''}</span>
    </div>
    <div class="step20-actions">
      <button type="button" id="deal20-save" ${locked ? 'disabled' : ''}>Сохранить заметку</button>
      <button type="button" id="deal20-complete" class="primary" ${locked || sbBlocked ? 'disabled' : ''} title="${sbBlocked ? 'Нужно право проверки СБ ТЛК' : ''}">${step.status === 'completed' ? 'Шаг выполнен' : sbBlocked ? 'Нет права проверки СБ' : 'Завершить шаг'}</button>
      <button type="button" id="deal20-skip" class="skip20" ${locked ? 'disabled' : ''}>Пропустить шаг</button>
    </div>
    ${earlierPending ? `<label class="check20"><input type="checkbox" id="deal20-skip-prev" ${locked ? 'disabled' : ''}> Пропустить также предыдущие незаполненные шаги (автоматически создадутся задачи закрыть их)</label>` : ''}
    <div id="deal20-step-status" class="muted20" style="margin-top:6px"></div>
    ${step.status === 'skipped' ? '<div class="warn20">Шаг пропущен. Автоматически создана задача закрыть пропущенный шаг — вернитесь к нему и заполните данные.</div>' : ''}
    ${step.status === 'completed' ? `<div class="ok20">Шаг выполнен${step.completed_at ? ' ' + esc(dt20(step.completed_at)) : ''}.</div>` : ''}
    ${!canManage ? '<p class="muted20">Вы не являетесь ответственным по сделке: можно дополнять доступные шаги.</p>' : ''}
    ${stepDocsMarkup20(n, step)}`;
}
function setStepStatus20(text, error = false) { const box = el20('deal20-step-status'); if (box) { box.textContent = text || ''; box.className = error ? 'error' : 'muted20'; } }
async function submitStep20(action) {
  const n = selectedStep20, id = currentDealId20, step = dealStep20(n);
  if (!id || step.hidden) return;
  if (action === 'skip' && !confirm('Пропустить шаг? Автоматически будет создана задача закрыть пропущенный шаг.')) return;
  const body = { note: val20('deal20-note') || '', revision: step.revision ?? 0 };
  if (step.mine !== false) body.visibility = checked20('deal20-vis') ? 'public' : 'private';
  if (action !== 'save') body.status = action === 'skip' ? 'skipped' : 'completed';
  if (action !== 'save' && checked20('deal20-skip-prev')) body.skip_previous = true;
  try {
    const res = await api('/api/deals/' + id + '/steps/' + n, { method: 'PATCH', body: JSON.stringify(body) });
    currentSteps20 = res;
    if (res.deal && currentDeal20) { currentDeal20.step = res.deal.step; currentDeal20.stage = res.deal.stage; currentDeal20.archived_at = res.deal.archived_at; currentDeal20.closed_at = res.deal.closed_at; }
    dealMailNotice20 = '';
    renderDealDialog20();
    notice(action === 'save' ? 'Заметка сохранена' : action === 'skip' ? 'Шаг пропущен. Создана задача закрыть пропущенный шаг.' : 'Шаг завершён');
  } catch (error) { setStepStatus20(error.message, true); noticeError20(error); if (error.status === 409) await reloadDeal20().catch(() => {}); }
}
async function notifyManager20(n) {
  const id = currentDealId20; if (!id) return;
  try {
    const res = await api('/api/deals/' + id + '/steps/' + n + '/notify-manager', { method: 'POST', body: '{}' });
    currentSteps20 = res;
    renderDealDialog20();
    const names = (res.notified || []).map(p => p.name).filter(Boolean).join(', ');
    notice('Уведомление отправлено: ' + (names || 'руководителю'));
  } catch (error) { setStepStatus20(error.message, true); noticeError20(error); }
}
async function uploadStepDocs20(n) {
  const input = el20('deal20-files'), files = input ? [...input.files] : [];
  if (!files.length) { notice('Выберите файл для прикрепления', true); return; }
  const id = currentDealId20; if (!id) return;
  const visibility = checked20('deal20-vis') ? 'public' : 'private';
  const side = n === 1 ? 'carrier' : n >= 4 ? 'client' : 'auto';
  const button = el20('deal20-upload'); if (button) button.disabled = true;
  let uploaded = 0, problems = [];
  for (const file of files) {
    try {
      if (file.size > 3670016) throw new Error('файл больше 3,5 МБ');
      if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) throw new Error('поддерживаются только PDF, JPEG и PNG');
      const base64 = await fileBase6420(file);
      const saved = await api('/api/deals/' + id + '/documents', { method: 'POST', body: JSON.stringify({ id: uuid20(), name: file.name, side, base64, step: n, visibility }) });
      uploaded++;
      if (!saved.duplicate) {
        try { await api('/api/deals/' + id + '/documents/' + saved.id + '/analyze', { method: 'POST', body: '{}' }); }
        catch (error) { problems.push(file.name + ' · ИИ: ' + error.message); }
      }
    } catch (error) { problems.push(file.name + ' · ' + error.message); }
  }
  if (currentDealId20 === id) { await reloadDeal20().catch(() => {}); }
  if (problems.length) notice('Загружено файлов: ' + uploaded + '. Замечания: ' + problems.join('; '), true);
  else notice('Документы прикреплены' + (n === 1 ? ' и отправлены ИИ-агенту на распознавание' : ''));
}
async function analyzeDealDoc20(docId) {
  const id = currentDealId20; if (!id) return;
  try {
    await api('/api/deals/' + id + '/documents/' + docId + '/analyze', { method: 'POST', body: '{}' });
    await reloadDeal20();
    notice('Документ обработан ИИ-агентом. Проверьте распознанные данные вручную.');
  } catch (error) { noticeError20(error); }
}
async function openDealDoc20(docId) {
  const id = currentDealId20; if (!id) return;
  const doc = allDocs20().find(d => d.id === docId);
  if (!doc) return;
  try {
    if (window.NexDesktop?.revealDealDocument) {
      await window.NexDesktop.revealDealDocument(id, { id: doc.id, name: doc.name, mime: doc.mime, size_bytes: doc.size_bytes });
      return;
    }
    const response = await fetch('/api/deals/' + id + '/documents/' + doc.id, { cache: 'no-store', headers: { 'X-Nexol-CSRF': typeof csrf !== 'undefined' ? csrf : '' } });
    if (!response.ok) throw new Error('Документ недоступен');
    downloadBlob20(await response.blob(), doc.name);
  } catch (error) { noticeError20(error); }
}
async function sendStepMail20(n) {
  const id = currentDealId20; if (!id) return;
  const status = el20('deal20-mail-status');
  const setStatus = (text, error = false) => { if (status) { status.textContent = text; status.className = error ? 'error' : 'muted20'; } dealMailNotice20 = text; };
  const accountId = val20('deal20-mail-account');
  const to = val20('deal20-mail-to').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
  const subject = val20('deal20-mail-subject').trim();
  const text = val20('deal20-mail-text');
  if (!accountId) { setStatus('Выберите почтовый ящик для отправки', true); return; }
  if (!to.length || to.some(a => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a))) { setStatus('Проверьте адресата: укажите корректный e-mail', true); return; }
  if (!subject) { setStatus('Укажите тему письма', true); return; }
  if (!text.trim()) { setStatus('Введите текст письма', true); return; }
  const checkedDocs = [...dealDialog20.querySelectorAll('[data-mail-attach]:checked')].map(box => allDocs20().find(d => d.id === box.dataset.mailAttach)).filter(Boolean).slice(0, 5);
  const button = el20('deal20-mail-send'); if (button) button.disabled = true;
  try {
    const attachments = [];
    for (const doc of checkedDocs) {
      const response = await fetch('/api/deals/' + id + '/documents/' + doc.id, { cache: 'no-store', headers: { 'X-Nexol-CSRF': typeof csrf !== 'undefined' ? csrf : '' } });
      if (!response.ok) throw new Error('Не удалось приложить файл ' + doc.name);
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
      attachments.push({ name: doc.name, base64: btoa(binary) });
    }
    const result = await api('/api/mail/send', { method: 'POST', body: JSON.stringify({ account_id: accountId, to, cc: [], subject, text, ...(attachments.length ? { attachments } : {}) }) });
    const warning = result?.warning ? ' ' + result.warning : '';
    setStatus('Письмо отправлено: ' + to.join(', ') + warning);
    notice('Письмо отправлено: ' + to.join(', '));
  } catch (error) { setStatus(error.message, true); noticeError20(error); }
  finally { if (button) button.disabled = false; }
}
function wireStepPanel20() {
  const n = selectedStep20;
  const save = el20('deal20-save'), complete = el20('deal20-complete'), skip = el20('deal20-skip'), notify = el20('deal20-notify');
  if (save) save.onclick = () => submitStep20('save');
  if (complete) complete.onclick = () => submitStep20('complete');
  if (skip) skip.onclick = () => submitStep20('skip');
  if (notify) notify.onclick = () => notifyManager20(n);
  const upload = el20('deal20-upload'); if (upload) upload.onclick = () => uploadStepDocs20(n);
  const mailSend = el20('deal20-mail-send'); if (mailSend) mailSend.onclick = () => sendStepMail20(n);
  const mailTo = el20('deal20-mail-to'), mailWarn = el20('deal20-mail-warn');
  if (mailTo && mailWarn) mailTo.oninput = () => {
    const addresses = mailTo.value.trim() || 'адрес не указан';
    mailWarn.innerHTML = `⚠ Внимательно проверьте адресата перед отправкой: <strong>${H20(addresses)}</strong>. Письмо нельзя отозвать после отправки.`;
  };
  const vis = el20('deal20-vis');
  if (vis) vis.onchange = () => {
    const label = vis.closest('.step20-actions')?.querySelector('.muted20');
    if (label) label.textContent = (vis.checked ? 'Публичная — видна руководителю отдела и генеральному директору.' : 'Приватная — видна только автору.') + (dealStep20(n).mine === false ? ' Видимость может менять только автор.' : '');
  };
  dealDialog20.querySelectorAll('[data-doc-open]').forEach(b => b.onclick = () => openDealDoc20(b.dataset.docOpen));
  dealDialog20.querySelectorAll('[data-doc-analyze]').forEach(b => b.onclick = async () => { b.disabled = true; try { await analyzeDealDoc20(b.dataset.docAnalyze); } finally { if (b.isConnected) b.disabled = false; } });
}
function readRate20(key) {
  const amount = val20('d20-' + key + '-amount').trim();
  return { amount: amount === '' ? null : amount, mode: val20('d20-' + key + '-mode') || 'without', rate: Number(val20('d20-' + key + '-rate') || 0) };
}
async function saveConditions20(fixAfter = false) {
  const id = currentDealId20; if (!id) return;
  const status = el20('d20-cond-status');
  const setStatus = (text, error = false) => { if (status) { status.textContent = text; status.className = error ? 'error' : 'muted20'; } };
  try {
    const details = {
      origin: val20('d20-origin').trim(), destination: val20('d20-destination').trim(), cargo: val20('d20-cargo').trim(),
      load_on: val20('d20-load-on'), load_time: val20('d20-load-time'), driver: val20('d20-driver').trim(), driver_phone: val20('d20-driver-phone').trim(),
      truck: val20('d20-truck').trim().toUpperCase(), trailer: val20('d20-trailer').trim().toUpperCase(), note: val20('d20-note-cond').trim(),
      client_rate: readRate20('client'), carrier_rate: readRate20('carrier')
    };
    let updated = await api('/api/deals/' + id, { method: 'PATCH', body: JSON.stringify({ details, revision: currentDeal20.revision }) });
    const wantedCarrier = val20('d20-carrier');
    if (wantedCarrier && wantedCarrier !== updated.carrier_id) {
      const carrier = dealCarriers20.find(c => c.id === wantedCarrier);
      if (!carrier?.inn) throw new Error('У перевозчика не указан ИНН');
      updated = await api('/api/deals/' + id + '/carrier', { method: 'POST', body: JSON.stringify({ inn: carrier.inn, revision: updated.revision }) });
    }
    if (fixAfter) {
      if (!updated.fixed_at) updated = await api('/api/deals/' + id + '/fix', { method: 'POST', body: JSON.stringify({ revision: updated.revision }) });
      notice('Условия сделки зафиксированы');
    } else notice('Условия сделки сохранены');
    currentDeal20 = updated; conditionsOpen20 = false;
    await reloadDeal20();
  } catch (error) { setStatus(error.message, true); noticeError20(error); if (error.status === 409) await reloadDeal20().catch(() => {}); }
}
function wireConditions20() {
  const save = el20('d20-cond-save'), fix = el20('d20-fix');
  if (save) save.onclick = () => saveConditions20(false);
  if (fix) fix.onclick = () => saveConditions20(true);
}

/* ------------------------------------------------------------------ carrier card */
async function openCarrier20(carrierId) {
  try {
    const data = await api('/api/carriers');
    const c = (data.carriers || []).find(x => x.id === carrierId);
    if (!c) { notice('Перевозчик не найден', true); return; }
    const q = c.email || c.inn || c.name || '';
    const mail = await api('/api/mail/messages?q=' + encodeURIComponent(q) + '&limit=20').catch(() => ({ messages: [] }));
    const messages = mail.messages || [];
    const html = `<div class="prof20-grid">
        <div class="detail"><span>Наименование</span><strong>${H20(c.name)}</strong></div>
        <div class="detail"><span>ИНН</span><strong>${H20(c.inn || '—')}</strong></div>
        <div class="detail"><span>Телефон</span><strong>${H20(c.phone || c.phones || '—')}</strong></div>
        <div class="detail"><span>Почта</span><strong>${H20(c.email || '—')}</strong></div>
        <div class="detail"><span>Контакты</span><strong>${H20(c.contacts || '—')}</strong></div>
        <div class="detail"><span>Маршруты</span><strong>${H20(c.routes || '—')}</strong></div>
      </div>
      ${c.description ? `<div class="prof20-section"><h3>Описание</h3><p>${H20(c.description)}</p></div>` : ''}
      <div class="prof20-section"><h3>История сообщений с почты · ${messages.length}</h3>
        ${messages.length ? messages.slice(0, 12).map(m => `<div class="prof20-mail-item"><strong>${H20(m.subject || 'Без темы')}</strong><small>${esc(dt20(m.sent_at))} · ${H20(m.sender || '')}</small><p>${H20(m.preview || '')}</p></div>`).join('') : '<p class="muted20">Писем от перевозчика не найдено.</p>'}
        <div class="step20-actions"><button type="button" id="cc20-mail">Открыть почту</button><button type="button" id="cc20-edit">Редактировать перевозчика</button></div>
      </div>`;
    openEditor('Перевозчик · ' + c.name, html, null);
    el20('cc20-mail').onclick = () => { closeEditor(); show('mail'); };
    el20('cc20-edit').onclick = () => editCarrier(c);
  } catch (error) { noticeError20(error); }
}

/* ------------------------------------------------------------------ merged services (tabs keep native webview state) */
const SERVICE_TABS20 = {
  rates: ['calculator', 'signl', 'yandex', '2gis', 'cargo', 'scales'],
  tools: ['clock', 'tracking', 'pdf', 'optimus']
};
const SERVICE_LABELS20 = {
  calculator: 'Калькулятор ставок', signl: 'Обзор «Сигнал»', yandex: 'Яндекс.Карты', '2gis': '2ГИС · грузовые',
  cargo: 'Cargo.RUN', scales: 'Весы и Платон', clock: 'Время регионов', tracking: '1Track', pdf: 'PDF',
  optimus: 'Оптимус МТС'
};
function svcPrefsKey20(kind) { return 'svc20.prefs.' + kind + '.' + (user?.id || 'anon'); }
function readSvcPrefs20(kind) {
  const saved = ls20.get(svcPrefsKey20(kind), null) || {};
  return {
    order: Array.isArray(saved.order) ? saved.order.filter(k => typeof k === 'string') : [],
    hidden: Array.isArray(saved.hidden) ? saved.hidden.filter(k => typeof k === 'string') : []
  };
}
function writeSvcPrefs20(kind, prefs) { ls20.set(svcPrefsKey20(kind), { order: [...new Set(prefs.order || [])], hidden: [...new Set(prefs.hidden || [])] }); }
function serviceAllKeys20(kind) {
  const base = SERVICE_TABS20[kind] || [];
  const extra = kind === 'tools' ? Object.keys(services).filter(k => k.startsWith('personal:')) : [];
  return [...base, ...extra].filter(k => services[k]);
}
function serviceKeys20(kind) {
  const all = serviceAllKeys20(kind);
  const prefs = readSvcPrefs20(kind);
  const hidden = new Set(prefs.hidden);
  const rank = key => { const i = prefs.order.indexOf(key); return i < 0 ? prefs.order.length + all.indexOf(key) : i; };
  const visible = all.filter(k => !hidden.has(k)).sort((a, b) => rank(a) - rank(b));
  if (!visible.length && all.length) { writeSvcPrefs20(kind, { order: all, hidden: [] }); return all; }
  return visible;
}
function serviceName20(key) {
  if (SERVICE_LABELS20[key]) return SERVICE_LABELS20[key];
  return services[key]?.name || key;
}
function hideMainSections20() {
  for (const node of mainEl20.children) if (node.tagName === 'SECTION') node.hidden = true;
  for (const id of ['job', 'search-controls', 'preset-bar', 'fleet-filters15', 'inn-search16']) { const node = el20(id); if (node) node.hidden = true; }
}
function attachServiceItem20(holder, item, kind) {
  const key = item.dataset.svcKey;
  let drag = null;
  const move = ev => {
    if (!drag || drag.id !== ev.pointerId) return;
    if (!drag.moved) {
      if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 6) return;
      drag.moved = true;
      item.classList.add('svc20-dragging'); holder.classList.add('svc20-reordering');
      document.body.classList.add('svc20-dragging-body');
    }
    ev.preventDefault();
    const siblings = [...holder.querySelectorAll('.svc20-tabitem:not(.svc20-dragging)')];
    let before = null;
    for (const sib of siblings) {
      const r = sib.getBoundingClientRect();
      if (ev.clientX < r.left + r.width / 2) { before = sib; break; }
    }
    if (before) {
      if (item.nextElementSibling !== before) holder.insertBefore(item, before);
    } else {
      const last = siblings[siblings.length - 1];
      if (last && item.previousElementSibling !== last) holder.insertBefore(item, last.nextElementSibling);
    }
    const hr = holder.getBoundingClientRect();
    if (ev.clientX < hr.left + 44) holder.scrollLeft -= 14;
    else if (ev.clientX > hr.right - 44) holder.scrollLeft += 14;
  };
  const finish = ev => {
    if (!drag || (ev && drag.id !== ev.pointerId)) return;
    const moved = drag.moved; drag = null;
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', finish, true);
    document.removeEventListener('pointercancel', finish, true);
    item.classList.remove('svc20-dragging'); holder.classList.remove('svc20-reordering'); document.body.classList.remove('svc20-dragging-body');
    if (!moved) return;
    item.dataset.dragged20 = '1';
    setTimeout(() => { delete item.dataset.dragged20; }, 140);
    const order = [...holder.querySelectorAll('.svc20-tabitem')].map(el => el.dataset.svcKey);
    const prefs = readSvcPrefs20(kind);
    writeSvcPrefs20(kind, { order: [...order, ...prefs.order.filter(k => !order.includes(k))], hidden: prefs.hidden });
  };
  item.onpointerdown = ev => {
    if (ev.button !== 0 || ev.pointerType === 'touch' || ev.target.closest('.svc20-x')) return;
    if (drag) finish();
    drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, moved: false };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', finish, true);
    document.addEventListener('pointercancel', finish, true);
  };
  item.onclick = ev => {
    if (ev.target.closest('.svc20-x')) return;
    if (item.dataset.dragged20) { ev.preventDefault(); delete item.dataset.dragged20; return; }
    if (key === service) { mountService20(); return; }
    service = key; serviceTab20[kind] = key; ls20.set('svc.' + kind, key);
    renderServiceTabs20(kind);
    mountService20();
  };
  item.querySelector('.svc20-x').onclick = ev => {
    ev.preventDefault(); ev.stopPropagation();
    confirmRemoveService20(kind, key);
  };
}
function renderServiceTabs20(kind) {
  const keys = serviceKeys20(kind);
  if (!keys.includes(service)) service = keys[0];
  const holder = el20('service-switcher');
  try { if (typeof rateHistoryButton !== 'undefined' && rateHistoryButton) rateHistoryButton.hidden = kind !== 'rates'; } catch { /* optional */ }
  if (!holder) return keys;
  const prefs = readSvcPrefs20(kind);
  const hiddenCount = serviceAllKeys20(kind).filter(k => prefs.hidden.includes(k) && !keys.includes(k)).length;
  holder.className = 'svc20-tabs'; holder.setAttribute('role', 'tablist');
  holder.innerHTML = keys.map(key => {
    const active = key === service;
    const name = serviceName20(key);
    return `<div class="svc20-tabitem${active ? ' active20' : ''}" data-svc-key="${H20(key)}" draggable="false"><button type="button" class="svc20-tab${active ? ' active20' : ''}" role="tab" aria-selected="${active}" data-svc20="${H20(key)}" title="Потяните, чтобы переместить">${H20(name)}</button><button type="button" class="svc20-x" data-svc-del20="${H20(key)}" title="Убрать сервис" aria-label="Убрать сервис «${H20(name)}»">×</button></div>`;
  }).join('');
  holder.querySelectorAll('.svc20-tabitem').forEach(item => attachServiceItem20(holder, item, kind));
  if (hiddenCount) {
    holder.classList.add('svc20-has-restore');
    const restore = document.createElement('button');
    restore.type = 'button'; restore.className = 'svc20-tab svc20-restore';
    restore.textContent = `↺ Вернуть убранные · ${hiddenCount}`;
    restore.title = 'Вернуть убранные встроенные сервисы';
    restore.onclick = () => {
      const current = readSvcPrefs20(kind);
      writeSvcPrefs20(kind, { order: current.order, hidden: [] });
      renderServiceTabs20(kind);
    };
    holder.append(restore);
  }
  if (kind === 'tools') {
    const manage = document.createElement('button');
    manage.type = 'button'; manage.className = 'svc20-tab svc20-manage'; manage.textContent = '+ Мой сервис';
    manage.title = 'Добавить личный сервис';
    manage.onclick = () => {
      if (typeof openPersonalService20 === 'function') openPersonalService20().catch(error => noticeError20(error));
    };
    holder.append(manage);
  }
  return keys;
}
function confirmRemoveService20(kind, key) {
  const name = serviceName20(key);
  const personal = key.startsWith('personal:');
  openEditor('Убрать сервис', `<p>Убрать «${H20(name)}» из вкладок?</p><p class="muted20">${personal ? 'Личный сервис будет удалён из вашего списка сервисов.' : 'Встроенный сервис скроется только у вас. Его можно вернуть кнопкой «Вернуть убранные».'}</p>`, async () => {
    return async () => { await removeServiceTab20(kind, key); };
  });
  const save = el20('save-editor');
  if (save) save.textContent = 'Убрать';
}
async function removeServiceTab20(kind, key) {
  const keys = serviceKeys20(kind);
  if (keys.length <= 1) { notice('Должен остаться хотя бы один сервис', true); return; }
  const name = serviceName20(key);
  if (key.startsWith('personal:')) {
    try {
      if (typeof personal20 === 'undefined' || !personal20) { if (typeof loadPersonal20 === 'function') await loadPersonal20(); }
      if (!personal20) throw new Error('Личные сервисы недоступны');
      const value = structuredClone(personal20);
      value.preferences.services = (value.preferences.services || []).filter(s => 'personal:' + s.id !== key);
      await savePersonal20(value);
    } catch (error) { noticeError20(error); return; }
  } else {
    const prefs = readSvcPrefs20(kind);
    writeSvcPrefs20(kind, { order: prefs.order, hidden: [...prefs.hidden, key] });
  }
  const remaining = serviceKeys20(kind);
  if (!remaining.includes(service)) {
    service = remaining[0]; serviceTab20[kind] = service; ls20.set('svc.' + kind, service);
  }
  renderServiceTabs20(kind);
  notice(`Сервис «${name}» убран`);
  await mountService20();
}
function refreshServices20(newKey) {
  if (!['rates', 'tools'].includes(view)) return;
  const kind = view;
  const keys = serviceKeys20(kind);
  if (newKey && keys.includes(newKey)) { service = newKey; serviceTab20[kind] = newKey; ls20.set('svc.' + kind, newKey); }
  else if (!keys.includes(service)) { service = keys[0]; serviceTab20[kind] = service; ls20.set('svc.' + kind, service); }
  renderServiceTabs20(kind);
  mountService20().catch(() => {});
}
async function mountService20() {
  if (!user || !['rates', 'tools'].includes(view) || dialogOpen) return;
  const kind = view;
  const info = services[service]; if (!info) return;
  const title = el20('service-title'), link = el20('service-browser');
  if (title) title.textContent = info.name;
  if (link) link.href = info.url;
  const quote = el20('quote-add'); if (quote) quote.hidden = kind !== 'rates';
  const routeBar = document.querySelector('#external-view .route-toolbar'); if (routeBar) routeBar.style.display = kind === 'rates' ? '' : 'none';
  const suggestions = el20('route-suggestions'); if (suggestions) suggestions.style.display = kind === 'rates' ? '' : 'none';
  const fallback = el20('remote-fallback');
  if (fallback) fallback.hidden = !!window.NexDesktop;
  if (!window.NexDesktop) {
    if (link) link.href = info.url;
    return;
  }
  const slot = el20('remote-slot'); if (!slot) return;
  const r = slot.getBoundingClientRect();
  try {
    await window.NexDesktop.show(service, { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(r.height)) });
    activity('service.' + service);
  } catch (error) { if (fallback) fallback.hidden = false; noticeError20(error); }
}
async function showServices20(kind) {
  active20 = kind; view = kind; ++nav;
  readonly = false; teamPerson = null; workspaceOwner = null;
  hideMainSections20();
  const external = el20('external-view'); if (external) external.hidden = false;
  document.body.classList.add('service-layout15'); document.body.classList.remove('assistant-page-active');
  window.NexDesktop?.hide();
  markNav20(kind);
  const title = names[kind] || (kind === 'rates' ? 'Ставки и маршруты' : 'Сервисы');
  const pt = el20('page-title'), ph = el20('page-heading'), pk = el20('page-kicker'), pm = el20('page-meta');
  if (pt) pt.textContent = title; if (ph) ph.textContent = title;
  if (pk) pk.textContent = 'ИНСТРУМЕНТЫ';
  if (pm) pm.textContent = kind === 'rates' ? 'Ставки, автомобили, карты и маршруты в одной вкладке · состояние сервисов сохраняется до перезапуска' : 'Полезные сервисы в одной вкладке · состояние сохраняется до перезапуска';
  const noticeBox = el20('notice'); if (noticeBox) noticeBox.hidden = true;
  const keys = serviceKeys20(kind);
  let stored = serviceTab20[kind];
  if (!keys.includes(stored)) stored = keys[0] || 'calculator';
  service = stored; serviceTab20[kind] = stored;
  renderServiceTabs20(kind);
  activity('view.' + kind);
  await mountService20();
  if (kind === 'rates' && typeof loadRoutes === 'function') loadRoutes().catch(() => {});
}

/* ------------------------------------------------------------------ home / CRM pages */
async function showHome20() {
  active20 = 'home'; view = 'home'; ++nav;
  readonly = false; teamPerson = null; workspaceOwner = null;
  hideMainSections20();
  homePage20.hidden = false;
  document.body.classList.remove('service-layout15', 'assistant-page-active');
  window.NexDesktop?.hide();
  markNav20('search');
  const pt = el20('page-title'), ph = el20('page-heading'), pk = el20('page-kicker'), pm = el20('page-meta');
  if (pt) pt.textContent = 'Главная'; if (ph) ph.textContent = 'Рабочее пространство'; if (pk) pk.textContent = 'NEXSEARCH'; if (pm) pm.textContent = '';
  const noticeBox = el20('notice'); if (noticeBox) noticeBox.hidden = true;
  renderHome20();
  activity('view.home');
  try { await refreshState(); refreshHomeJob20(); } catch (error) { if (error?.status === 401) signOut(); }
}
async function showCrmPage20(tab) {
  active20 = 'crm';
  if (tab) {
    crmTab20 = tab; ls20.set('crm.tab', tab);
    if (tab === 'clients') { clientsOpen20 = true; ls20.set('crm.clientsOpen', true); }
  }
  view = 'crm'; ++nav;
  readonly = false; teamPerson = null; workspaceOwner = null;
  hideMainSections20();
  crmPage20.hidden = false;
  document.body.classList.remove('service-layout15', 'assistant-page-active');
  window.NexDesktop?.hide();
  markNav20('crm');
  const noticeBox = el20('notice'); if (noticeBox) noticeBox.hidden = true;
  markCrmTabs20();
  applyCrmHeader20();
  await refreshCrm20();
  activity('view.crm.' + crmTab20);
}

/* ------------------------------------------------------------------ mail Russian folder names */
try {
  Object.assign(mailFolderTitles16, {
    templates: 'Шаблоны', template: 'Шаблоны', notes: 'Заметки', todo: 'Задачи', tasks: 'Задачи', receipts: 'Квитанции',
    newsletters: 'Рассылки', social: 'Соцсети', updates: 'Уведомления', forums: 'Форумы', promotions: 'Акции',
    travel: 'Путешествия', invoices: 'Счета', orders: 'Заказы', work: 'Работа', personal: 'Личное', other: 'Другое',
    junk: 'Спам', deleted: 'Удалённые', deleteditems: 'Удалённые', junkemail: 'Спам', sentitems: 'Отправленные',
    sentmail: 'Отправленные', drafts: 'Черновики', archive: 'Архив', spam: 'Спам', trash: 'Корзина', inbox: 'Входящие', sent: 'Отправленные',
    allmail: 'Вся почта', starred: 'Помеченные', flagged: 'Помеченные', important: 'Важные', outbox: 'Исходящие'
  });
  for (const key of Object.keys(mailFolderTitles16)) if (!mailFolderAliases16.has(key)) mailFolderAliases16.set(key, key);
  mailFolderAliases16.set('templates', 'templates'); mailFolderAliases16.set('template', 'templates');
  mailFolderAliases16.set('deletedmessages', 'trash'); mailFolderAliases16.set('wastebasket', 'trash'); mailFolderAliases16.set('bulkmail', 'spam');
} catch { /* legacy mail module is optional in isolated tests */ }

/* ------------------------------------------------------------------ NexGPT rename */
try {
  const gptTab = document.querySelector('.sidebar [data-view="assistant"]');
  if (gptTab) { gptTab.innerHTML = '<span aria-hidden="true">✦</span>NexGPT<i hidden></i>'; gptTab.setAttribute('aria-label', 'NexGPT'); }
  const gptPage = el20('assistant-workspace');
  if (gptPage) gptPage.setAttribute('aria-label', 'NexGPT');
  document.querySelectorAll('#assistant-workspace h1,#assistant-workspace h2,#assistant-workspace [aria-label]').forEach(node => {
    if (node.childNodes.length === 1 && node.firstChild.nodeType === 3 && /ИИ[- ]ассистент/i.test(node.textContent)) node.textContent = node.textContent.replace(/ИИ[- ]ассистент/ig, 'NexGPT');
    if (node.getAttribute?.('aria-label') && /ИИ[- ]ассистент/i.test(node.getAttribute('aria-label'))) node.setAttribute('aria-label', node.getAttribute('aria-label').replace(/ИИ[- ]ассистент/ig, 'NexGPT'));
  });
} catch { /* optional */ }

/* ------------------------------------------------------------------ wrappers */
const showBefore20 = show;
show = async next => {
  if (next === 'search') return showHome20();
  if (next === 'crm') return showCrmPage20();
  if (next === 'clients') return showCrmPage20('clients');
  if (next === 'carriers') return showCrmPage20('carriers');
  if (next === 'deals') return showCrmPage20('deals');
  if (next === 'rates' || next === 'maps') return showServices20('rates');
  if (next === 'vat') return showServices20('rates');
  if (next === 'tools') return showServices20('tools');
  if (active20 === 'home' || active20 === 'crm' || active20 === 'rates' || active20 === 'tools') {
    homePage20.hidden = true; crmPage20.hidden = true;
    if (el20('external-view')) el20('external-view').hidden = true;
  }
  active20 = next;
  const result = await showBefore20(next);
  markNav20(next);
  return result;
};
const loadBefore20 = load;
load = async (...args) => {
  if (view === 'home' || view === 'rates' || view === 'tools') return;
  if (view === 'crm') return refreshCrm20();
  return loadBefore20(...args);
};
const metaBefore20 = meta;
meta = () => {
  if (['home', 'crm', 'rates', 'tools'].includes(view)) return;
  metaBefore20();
};
const enterBefore20 = enter;
enter = async person => {
  const result = await enterBefore20(person);
  if (user?.id === person.id) {
    homeOrder20 = ls20.get(userKey20('home-order'), ['search', 'map', 'stats', 'tasks']);
    tzCity20 = tzResolve20(ls20.get(userKey20('tz-city'), null));
    serviceTab20 = { rates: ls20.get('svc.rates', 'calculator'), tools: ls20.get('svc.tools', 'clock') };
    if (active20 === 'home' && !homePage20.hidden) renderHome20();
  }
  return result;
};
const signOutBefore20 = signOut;
signOut = (...args) => {
  if (dealDialog20.open) { dealDialog20.close(); }
  currentDealId20 = null; currentDeal20 = null; currentSteps20 = null;
  if (homeTimer20) { clearInterval(homeTimer20); homeTimer20 = null; }
  document.querySelectorAll('.home20-ctx').forEach(n => n.remove());
  homePage20.hidden = true; crmPage20.hidden = true; active20 = null;
  return signOutBefore20(...args);
};
const closeEditorBefore20 = closeEditor;
closeEditor = (...args) => {
  closeEditorBefore20(...args);
  if ((view === 'rates' || view === 'tools') && user && !dialogOpen) mountService20().catch(() => {});
};

/* ------------------------------------------------------------------ init */
rebuildNav20();
if (typeof buildServices === 'function') buildServices = () => { if (view === 'rates' || view === 'tools') renderServiceTabs20(view); };
if (typeof loadPersonal20 === 'function') {
  const loadPersonalBefore20 = loadPersonal20;
  loadPersonal20 = async () => {
    const result = await loadPersonalBefore20();
    if (user && (view === 'tools' || view === 'rates') && !dialogOpen) {
      const keys = serviceKeys20(view);
      if (!keys.includes(service) && keys.length) { service = keys[0]; serviceTab20[view] = service; }
      renderServiceTabs20(view);
      mountService20().catch(() => {});
    }
    return result;
  };
  if (user) loadPersonal20().catch(() => {});
}
if (window.NexDeal) {
  window.NexDeal.open = async id => { await showCrmPage20('deals'); await openDeal20(id); };
}
mountService = mountService20;
const criteriaDialog20 = el20('criteria-dialog');
if (criteriaDialog20) criteriaDialog20.addEventListener('close', () => { if (view === 'home') refreshHomeMeta20(); if (view === 'crm' && crmTab20 === 'leads') refreshCrm20().catch(() => {}); });
})();
