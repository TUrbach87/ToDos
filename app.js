'use strict';
/* ============================================================
   Meine ToDos – Web-App (PWA)
   Daten liegen nur auf dem Gerät (IndexedDB).
   ============================================================ */

// ---------- Datenbank (IndexedDB) ----------
const DB_NAME = 'todos-db';
let db;
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const s of ['todos', 'groups', 'photos', 'events']) {
        if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const dbAll = store => tx(store, 'readonly', s => s.getAll());
const dbGet = (store, id) => tx(store, 'readonly', s => s.get(id));
const dbPut = (store, obj) => tx(store, 'readwrite', s => s.put(obj));
const dbDel = (store, id) => tx(store, 'readwrite', s => s.delete(id));
const dbClear = store => tx(store, 'readwrite', s => s.clear());

// ---------- Zustand ----------
let todos = [];
let groups = [];
let events = [];   // Termine & Urlaube
const settings = Object.assign(
  { view: 'all', sort: 'priority', group: '', lastBackup: 0, backupHint: 0, showHolidays: true, showSchool: true,
    theme: 'auto', accent: '#2563eb' },
  JSON.parse(localStorage.getItem('todo-settings') || '{}')
);
const saveSettings = () => localStorage.setItem('todo-settings', JSON.stringify(settings));

// ---------- Design & Farben ----------
const PALETTE = ['#2563eb', '#0284c7', '#0891b2', '#0d9488', '#16a34a', '#65a30d', '#ca8a04', '#f59e0b',
  '#ea580c', '#dc2626', '#e11d48', '#db2777', '#c026d3', '#9333ea', '#4f46e5', '#64748b', '#78716c', '#1f2937'];
const DEFAULT_CAL = { urlaub: '#0891b2', termin: '#9333ea', holiday: '#dc2626', school: '#f59e0b' };
settings.calColors = Object.assign({}, DEFAULT_CAL, settings.calColors || {});
const darkMQ = matchMedia('(prefers-color-scheme: dark)');
function applyDesign() {
  const root = document.documentElement;
  const dark = settings.theme === 'dark' || (settings.theme === 'auto' && darkMQ.matches);
  root.classList.toggle('dark', dark);
  root.style.setProperty('--accent', settings.accent);
  for (const [k, c] of Object.entries(settings.calColors)) root.style.setProperty('--c-' + k, c);
  document.querySelector('meta[name="theme-color"]').content = dark ? '#0f1115' : settings.accent;
}
darkMQ.addEventListener('change', () => { if (settings.theme === 'auto') applyDesign(); });
applyDesign();
const evColor = ev => ev.color || settings.calColors[ev.type] || DEFAULT_CAL.termin;

// Farbauswahl (optional mit „Standard")
function colorPicker(el, value, onPick, withDefault) {
  const dot = typeof withDefault === 'string' ? `<span style="color:${withDefault}">●</span> ` : '';
  el.innerHTML = (withDefault ? `<button type="button" class="default ${!value ? 'active' : ''}" data-c="">${dot}Standard</button>` : '') +
    PALETTE.map(c => `<button type="button" class="${c === value ? 'active' : ''}" data-c="${c}" style="background:${c}" aria-label="Farbe"></button>`).join('');
  el.onclick = e => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    onPick(b.dataset.c);
    colorPicker(el, b.dataset.c, onPick, withDefault);
  };
}

const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const COLORS = ['#2563eb', '#16a34a', '#dc2626', '#f59e0b', '#9333ea', '#db2777', '#0891b2', '#65a30d', '#ea580c', '#64748b'];
const EMOJIS = ['📋', '🏠', '💼', '🛒', '🎉', '🎨', '💡', '📞', '🚗', '💊', '🏋️', '📚', '💰', '🎁', '🌿', '🔧', '✈️', '❤️', '⭐', '🍽️'];
const PRIO_NAMES = ['Keine', 'Niedrig', 'Mittel', 'Hoch'];
const REPEAT_NAMES = { daily: 'täglich', weekdays: 'werktags', weekly: 'wöchentlich', biweekly: 'alle 2 Wochen', monthly: 'monatlich', yearly: 'jährlich' };
const WEEKDAYS = ['sonntag', 'montag', 'dienstag', 'mittwoch', 'donnerstag', 'freitag', 'samstag'];
const WD_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

// ---------- Datums-Hilfen ----------
const pad = n => String(n).padStart(2, '0');
const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => dateStr(new Date());
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return dateStr(d); };
const dayDiff = s => Math.round((parseDate(s) - parseDate(todayStr())) / 86400000);

function dueTime(t) {
  if (!t.due) return null;
  const d = parseDate(t.due);
  const [h, m] = (t.time || '09:00').split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}
function remindTime(t) {
  const due = dueTime(t);
  if (due == null || t.remind == null || t.remind < 0) return null;
  return due - t.remind * 60000;
}
function dateLabel(s) {
  const diff = dayDiff(s);
  if (diff === 0) return 'Heute';
  if (diff === 1) return 'Morgen';
  if (diff === 2) return 'Übermorgen';
  if (diff === -1) return 'Gestern';
  const d = parseDate(s);
  const base = `${WD_SHORT[d.getDay()]}, ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`;
  return d.getFullYear() !== new Date().getFullYear() ? base + d.getFullYear() : base;
}
function nextDate(s, repeat) {
  const d = parseDate(s);
  switch (repeat) {
    case 'daily': d.setDate(d.getDate() + 1); break;
    case 'weekdays': do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6); break;
    case 'weekly': d.setDate(d.getDate() + 7); break;
    case 'biweekly': d.setDate(d.getDate() + 14); break;
    case 'monthly': {
      const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1);
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); break;
    }
    case 'yearly': d.setFullYear(d.getFullYear() + 1); break;
  }
  return dateStr(d);
}

// ---------- Schnelleingabe auswerten ----------
function parseQuick(text) {
  const r = { title: text, priority: 0, group: null, due: null, time: null };
  let t = ' ' + text + ' ';
  // Gruppe: #Name
  t = t.replace(/\s#([\p{L}\p{N}_-]+)/u, (_, g) => { r.group = g; return ' '; });
  // Priorität: !1 !2 !3 oder !!! / !! / !
  t = t.replace(/\s!([1-3])(?=\s)/, (_, p) => { r.priority = +p; return ' '; });
  if (!r.priority) t = t.replace(/\s(!{1,3})(?=\s)/, (_, p) => { r.priority = p.length; return ' '; });
  // Uhrzeit: 15:30, 15.30 Uhr, 15 Uhr, um 15 Uhr
  t = t.replace(/\s(?:um\s)?(\d{1,2})[:.](\d{2})(?:\s?uhr)?(?=\s)/i, (m, h, mi) => {
    if (+h > 23 || +mi > 59) return m;
    r.time = `${pad(h)}:${mi}`; return ' ';
  });
  if (!r.time) t = t.replace(/\s(?:um\s)?(\d{1,2})\s?uhr(?=\s)/i, (m, h) => {
    if (+h > 23) return m;
    r.time = `${pad(h)}:00`; return ' ';
  });
  // Datum
  const today = todayStr();
  t = t.replace(/\s(heute|morgen|übermorgen|uebermorgen)(?=\s)/i, (_, w) => {
    w = w.toLowerCase();
    r.due = w === 'heute' ? today : w === 'morgen' ? addDays(today, 1) : addDays(today, 2);
    return ' ';
  });
  if (!r.due) t = t.replace(/\s(?:am\s|nächsten?\s)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)(?=\s)/i, (_, w) => {
    const target = WEEKDAYS.indexOf(w.toLowerCase());
    let diff = (target - new Date().getDay() + 7) % 7;
    if (diff === 0) diff = 7;
    r.due = addDays(today, diff); return ' ';
  });
  if (!r.due) t = t.replace(/\s(?:am\s)?(\d{1,2})\.(\d{1,2})\.(\d{2,4})?(?=\s)/, (m, d, mo, y) => {
    const now = new Date();
    let year = y ? (+y < 100 ? 2000 + +y : +y) : now.getFullYear();
    const cand = new Date(year, +mo - 1, +d);
    if (cand.getMonth() !== +mo - 1) return m;
    if (!y && dateStr(cand) < today) cand.setFullYear(year + 1);
    r.due = dateStr(cand); return ' ';
  });
  if (r.time && !r.due) {
    // Uhrzeit ohne Datum: heute, oder morgen falls schon vorbei
    const [h, mi] = r.time.split(':').map(Number);
    const now = new Date();
    r.due = (h * 60 + mi > now.getHours() * 60 + now.getMinutes()) ? today : addDays(today, 1);
  }
  r.title = t.replace(/\s+/g, ' ').trim() || text.trim();
  return r;
}

// ---------- Fotos ----------
const urlCache = new Map();
async function photoURL(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const p = await dbGet('photos', id);
  if (!p) return '';
  const url = URL.createObjectURL(p.blob);
  urlCache.set(id, url);
  return url;
}
async function compressImage(file, max = 1600, quality = 0.82) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(b => res(b || file), 'image/jpeg', quality));
  } catch {
    return file;
  }
}
async function storePhoto(file) {
  const blob = await compressImage(file);
  const id = uid();
  await dbPut('photos', { id, blob });
  return id;
}
async function deletePhotoIfUnused(id, exceptTodoId) {
  const used = todos.some(t => t.id !== exceptTodoId && t.photos.includes(id));
  if (!used) {
    await dbDel('photos', id);
    if (urlCache.has(id)) { URL.revokeObjectURL(urlCache.get(id)); urlCache.delete(id); }
  }
}

// ---------- Daten laden ----------
function normalize(t) {
  return Object.assign({
    notes: '', groupId: '', priority: 0, due: null, time: null, remind: -1, repeat: '',
    subtasks: [], photos: [], done: false, doneAt: null, createdAt: Date.now(), notifiedFor: null
  }, t);
}
async function load() {
  db = await openDB();
  todos = (await dbAll('todos')).map(normalize);
  events = (await dbAll('events')).map(normalizeEvent);
  groups = await dbAll('groups');
  if (!groups.length && !localStorage.getItem('todo-initialized')) {
    const defaults = [
      { name: 'Persönlich', emoji: '🏠', color: '#2563eb' },
      { name: 'Arbeit', emoji: '💼', color: '#16a34a' },
      { name: 'Einkauf', emoji: '🛒', color: '#f59e0b' }
    ];
    for (const [i, g] of defaults.entries()) {
      const grp = { id: uid(), order: i, ...g };
      groups.push(grp);
      await dbPut('groups', grp);
    }
    localStorage.setItem('todo-initialized', '1');
  }
  groups.sort((a, b) => a.order - b.order);
  if (settings.group && !groups.find(g => g.id === settings.group)) settings.group = '';
}
const saveTodo = t => dbPut('todos', t);
const groupById = id => groups.find(g => g.id === id);

// ---------- Sortieren & Filtern ----------
function cmp(a, b) {
  const byDate = (x, y) => {
    const dx = dueTime(x) ?? Infinity, dy = dueTime(y) ?? Infinity;
    return dx - dy;
  };
  switch (settings.sort) {
    case 'date': return byDate(a, b) || b.priority - a.priority;
    case 'created': return b.createdAt - a.createdAt;
    case 'alpha': return a.title.localeCompare(b.title, 'de');
    case 'group': {
      const ga = groupById(a.groupId)?.order ?? 999, gb = groupById(b.groupId)?.order ?? 999;
      return ga - gb || b.priority - a.priority || byDate(a, b);
    }
    default: return b.priority - a.priority || byDate(a, b) || b.createdAt - a.createdAt;
  }
}
function visibleTodos() {
  const q = $('searchInput').value.trim().toLowerCase();
  return todos.filter(t => {
    if (settings.group && t.groupId !== settings.group) return false;
    if (q) {
      const hay = (t.title + ' ' + t.notes + ' ' + t.subtasks.map(s => s.text).join(' ')).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    const today = todayStr();
    switch (settings.view) {
      case 'today': return !t.done && t.due && t.due <= today;
      case 'upcoming': return !t.done && t.due && t.due > today;
      case 'done': return t.done;
      case 'calendar': return true;
      default: return !t.done;
    }
  });
}

// ---------- Anzeige ----------
const VIEW_TITLES = { all: 'Alle ToDos', today: 'Heute', upcoming: 'Anstehend', calendar: 'Kalender', done: 'Erledigt' };
const EMPTY_TEXTS = {
  all: 'Noch keine ToDos.<br>Tippe unten etwas ein!',
  today: 'Für heute ist nichts geplant. 🎉',
  upcoming: 'Keine anstehenden Termine.',
  done: 'Noch nichts erledigt.'
};

function render() {
  document.querySelectorAll('#views button').forEach(b => b.classList.toggle('active', b.dataset.view === settings.view));
  const g = groupById(settings.group);
  $('viewTitle').textContent = (g ? g.emoji + ' ' + g.name + ' · ' : '') + VIEW_TITLES[settings.view];
  renderGroupChips();

  const list = visibleTodos();
  const el = $('list');
  el.innerHTML = '';
  if (settings.view === 'calendar') {
    $('empty').classList.add('hidden');
    renderCalendar(el, list);
    return;
  }
  $('empty').classList.toggle('hidden', list.length > 0);
  $('emptyText').innerHTML = $('searchInput').value.trim() ? 'Nichts gefunden.' : EMPTY_TEXTS[settings.view];

  const sections = [];
  const today = todayStr();
  if (settings.view === 'done') {
    list.sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
    sections.push({ title: '', items: list });
  } else if (settings.view === 'today') {
    const info = dayInfoLines(today);
    if (info) el.appendChild(info);
    sections.push({ title: 'Termine heute', items: eventsOn(today) });
    sections.push({ title: 'Überfällig', cls: 'overdue', items: list.filter(t => t.due < today).sort(cmp) });
    sections.push({ title: 'ToDos heute', items: list.filter(t => t.due === today).sort(cmp) });
  } else if (settings.view === 'upcoming') {
    const byDay = {};
    list.forEach(t => (byDay[t.due] ||= []).push(t));
    Object.keys(byDay).forEach(d => byDay[d].sort(cmp));
    // Termine & Urlaube der nächsten 90 Tage (nach Beginn-Datum)
    const evEnd = addDays(today, 90);
    for (const ev of filteredEvents()) {
      for (const o of eventOccurrences(ev, addDays(today, 1), evEnd)) {
        if (o.start > today) (byDay[o.start] ||= []).unshift(o);
      }
    }
    Object.keys(byDay).sort().forEach(d => {
      const extra = [holidayOn(d) && '🎉 ' + holidayOn(d)].filter(Boolean).join(' ');
      sections.push({ title: dateLabel(d) + (extra ? ' · ' + extra : ''), items: byDay[d] });
    });
  } else if (settings.sort === 'group' && !settings.group) {
    const byG = {};
    list.forEach(t => (byG[groupById(t.groupId) ? t.groupId : ''] ||= []).push(t));
    groups.forEach(gr => byG[gr.id] && sections.push({ title: gr.emoji + ' ' + gr.name, items: byG[gr.id].sort(cmp) }));
    if (byG['']) sections.push({ title: 'Ohne Gruppe', items: byG[''].sort(cmp) });
  } else {
    const overdue = list.filter(t => t.due && t.due < today).sort(cmp);
    const rest = list.filter(t => !(t.due && t.due < today)).sort(cmp);
    if (overdue.length) sections.push({ title: 'Überfällig', cls: 'overdue', items: overdue });
    sections.push({ title: overdue.length ? 'Offen' : '', items: rest });
  }

  for (const s of sections) {
    if (!s.items.length) continue;
    if (s.title) {
      const h = document.createElement('div');
      h.className = 'section-title ' + (s.cls || '');
      h.textContent = `${s.title} (${s.items.length})`;
      el.appendChild(h);
    }
    s.items.forEach(t => el.appendChild(t.ev ? renderEvent(t) : renderItem(t)));
  }
  const shown = sections.reduce((n, s) => n + s.items.length, 0);
  $('empty').classList.toggle('hidden', shown > 0);
}

// ---------- Feiertage Berlin (werden berechnet, gehen für jedes Jahr) ----------
function easterSunday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return dateStr(new Date(y, month - 1, day));
}
const holidayCache = {};
function holidaysOf(y) {
  if (holidayCache[y]) return holidayCache[y];
  const e = easterSunday(y);
  const h = {};
  const add = (d, n) => { h[d] = h[d] ? h[d] + ' / ' + n : n; };
  add(`${y}-01-01`, 'Neujahr');
  if (y >= 2019) add(`${y}-03-08`, 'Internationaler Frauentag');
  add(addDays(e, -2), 'Karfreitag');
  add(addDays(e, 1), 'Ostermontag');
  add(`${y}-05-01`, 'Tag der Arbeit');
  if (y === 2020 || y === 2025) add(`${y}-05-08`, 'Tag der Befreiung');
  add(addDays(e, 39), 'Christi Himmelfahrt');
  add(addDays(e, 50), 'Pfingstmontag');
  add(`${y}-10-03`, 'Tag der Deutschen Einheit');
  add(`${y}-12-25`, '1. Weihnachtsfeiertag');
  add(`${y}-12-26`, '2. Weihnachtsfeiertag');
  return (holidayCache[y] = h);
}
const holidayOn = ds => settings.showHolidays ? holidaysOf(+ds.slice(0, 4))[ds] || null : null;

// ---------- Schulferien Berlin ----------
// Eingebaute Daten (Quelle: OpenHolidays API, Stand 12/2026). Online wird alle 7 Tage aktualisiert.
const SCHOOL_BUILTIN = [
  ['2025-02-03', '2025-02-08', 'Winterferien'], ['2025-04-14', '2025-04-25', 'Osterferien'],
  ['2025-05-02', '2025-05-02', 'Unterrichtsfreier Tag'], ['2025-05-30', '2025-05-30', 'Unterrichtsfreier Tag'],
  ['2025-06-10', '2025-06-10', 'Pfingstferien'], ['2025-07-24', '2025-09-06', 'Sommerferien'],
  ['2025-10-20', '2025-11-01', 'Herbstferien'], ['2025-12-22', '2026-01-02', 'Weihnachtsferien'],
  ['2026-02-02', '2026-02-07', 'Winterferien'], ['2026-03-30', '2026-04-10', 'Osterferien'],
  ['2026-05-15', '2026-05-15', 'Unterrichtsfreier Tag'], ['2026-05-26', '2026-05-26', 'Pfingstferien'],
  ['2026-07-09', '2026-08-22', 'Sommerferien'], ['2026-10-19', '2026-10-31', 'Herbstferien'],
  ['2026-12-23', '2027-01-02', 'Weihnachtsferien'],
  ['2027-02-01', '2027-02-06', 'Winterferien'], ['2027-03-22', '2027-04-02', 'Osterferien'],
  ['2027-05-07', '2027-05-07', 'Unterrichtsfreier Tag'], ['2027-05-18', '2027-05-19', 'Pfingstferien'],
  ['2027-07-01', '2027-08-14', 'Sommerferien'], ['2027-10-11', '2027-10-23', 'Herbstferien'],
  ['2027-12-22', '2027-12-31', 'Weihnachtsferien'],
  ['2028-01-31', '2028-02-05', 'Winterferien'], ['2028-04-10', '2028-04-22', 'Osterferien'],
  ['2028-05-26', '2028-05-26', 'Unterrichtsfreier Tag'], ['2028-06-01', '2028-06-02', 'Pfingstferien'],
  ['2028-07-01', '2028-08-12', 'Sommerferien'], ['2028-10-02', '2028-10-14', 'Herbstferien'],
  ['2028-12-22', '2029-01-02', 'Weihnachtsferien']
].map(([start, end, name]) => ({ start, end, name }));

let school = (() => {
  try {
    const c = JSON.parse(localStorage.getItem('school-holidays') || 'null');
    if (c && Array.isArray(c.items) && c.items.length) return c;
  } catch {}
  return { fetched: 0, items: SCHOOL_BUILTIN };
})();
const schoolOn = ds => settings.showSchool ? school.items.find(s => s.start <= ds && s.end >= ds) || null : null;

async function updateSchoolHolidays(force) {
  const WEEK = 7 * 86400000;
  if (!force && Date.now() - school.fetched < WEEK) return false;
  if (!navigator.onLine) { if (force) toast('Keine Internetverbindung.'); return false; }
  const y = new Date().getFullYear();
  const from = `${y - 1}-01-01`, to = `${y + 1}-12-31`;   // 3 Jahre je Abruf
  const url = `https://openholidaysapi.org/SchoolHolidays?countryIsoCode=DE&subdivisionCode=DE-BE&languageIsoCode=DE&validFrom=${from}&validTo=${to}`;
  const url2 = `https://openholidaysapi.org/SchoolHolidays?countryIsoCode=DE&subdivisionCode=DE-BE&languageIsoCode=DE&validFrom=${y + 2}-01-01&validTo=${y + 2}-12-31`;
  try {
    const conv = list => list.map(h => ({ start: h.startDate, end: h.endDate, name: (h.name?.find(n => n.language === 'DE') || h.name?.[0])?.text || 'Ferien' }));
    const r1 = await fetch(url, { headers: { accept: 'application/json' } });
    if (!r1.ok) throw new Error(r1.status);
    let fresh = conv(await r1.json());
    let to2 = to;
    try {
      const r2 = await fetch(url2, { headers: { accept: 'application/json' } });
      if (r2.ok) { fresh = fresh.concat(conv(await r2.json())); to2 = `${y + 2}-12-31`; }
    } catch {}
    if (!fresh.length) throw new Error('leer');
    // Alte Einträge im abgerufenen Zeitraum ersetzen, ältere/spätere behalten
    const keep = school.items.filter(s => s.start < from || s.start > to2);
    const items = keep.concat(fresh).sort((a, b) => a.start.localeCompare(b.start));
    school = { fetched: Date.now(), items };
    localStorage.setItem('school-holidays', JSON.stringify(school));
    if (force) toast('Schulferien aktualisiert ✓');
    return true;
  } catch {
    if (force) toast('Schulferien konnten nicht geladen werden. Die eingebauten Daten bleiben aktiv.');
    return false;
  }
}
function updateSchoolState() {
  const last = school.items[school.items.length - 1];
  $('schoolState').textContent = `Schulferien bekannt bis ${last ? fmtDate(last.end) : '–'}` +
    (school.fetched ? ` · zuletzt aktualisiert ${new Date(school.fetched).toLocaleDateString('de-DE')}` : ' · eingebaute Daten');
}
const fmtDate = s => { const d = parseDate(s); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`; };
const fmtShort = s => { const d = parseDate(s); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`; };

// ---------- Termine & Urlaube ----------
function normalizeEvent(e) {
  const ev = Object.assign({ type: 'termin', title: '', color: '', start: todayStr(), end: null, allDay: false, time: null, endTime: null,
    location: '', notes: '', remind: -1, repeat: '', notifiedFor: 0, createdAt: Date.now() }, e);
  if (!ev.end || ev.end < ev.start) ev.end = ev.start;
  if (ev.type === 'urlaub') ev.allDay = true;
  return ev;
}
const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);

// Alle Vorkommen eines Termins, die den Zeitraum [from, to] berühren
function eventOccurrences(ev, from, to) {
  const len = daysBetween(ev.start, ev.end);
  const out = [];
  let s = ev.start, guard = 0;
  if (ev.repeat && addDays(s, len) < from) {
    // schnell vorspulen (große Abstände)
    while (addDays(s, len) < from && guard++ < 3000) s = nextDate(s, ev.repeat);
  }
  guard = 0;
  while (s <= to && guard++ < 500) {
    const e = addDays(s, len);
    if (e >= from) out.push({ ev, start: s, end: e });
    if (!ev.repeat) break;
    s = nextDate(s, ev.repeat);
  }
  return out;
}
function eventsOn(ds, list = filteredEvents()) {
  const out = [];
  for (const ev of list) out.push(...eventOccurrences(ev, ds, ds));
  return out.sort((a, b) => (b.ev.type === 'urlaub') - (a.ev.type === 'urlaub') || (a.ev.allDay ? '00' : a.ev.time || '00').localeCompare(b.ev.allDay ? '00' : b.ev.time || '00'));
}
function filteredEvents() {
  if (settings.group) return [];            // Gruppen-Filter gilt nur für ToDos
  const q = $('searchInput').value.trim().toLowerCase();
  if (!q) return events;
  return events.filter(e => (e.title + ' ' + e.notes + ' ' + e.location).toLowerCase().includes(q));
}
function occStartMs(o) {
  const d = parseDate(o.start);
  const [h, m] = (o.ev.allDay ? '09:00' : o.ev.time || '09:00').split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}
function occEndMs(o) {
  const d = parseDate(o.end);
  if (o.ev.allDay || !(o.ev.endTime || o.ev.time)) { d.setHours(23, 59, 0, 0); return d.getTime(); }
  const [h, m] = (o.ev.endTime || o.ev.time).split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}
function eventTimeLabel(o) {
  const ev = o.ev;
  const multi = o.start !== o.end;
  if (ev.allDay) return multi ? `${fmtShort(o.start)} – ${fmtShort(o.end)} (${daysBetween(o.start, o.end) + 1} Tage)` : 'ganztägig';
  const t = ev.time ? ev.time + (ev.endTime ? '–' + ev.endTime : ' Uhr') : '';
  return multi ? `${fmtShort(o.start)} ${ev.time || ''} – ${fmtShort(o.end)} ${ev.endTime || ''}` : t;
}
function renderEvent(o) {
  const ev = o.ev;
  const div = document.createElement('div');
  div.className = `item event ${ev.type}`;
  div.style.borderLeftColor = evColor(ev);
  div.style.setProperty('--evc', evColor(ev));
  const meta = [`<span class="badge">🕒 ${esc(eventTimeLabel(o))}</span>`];
  if (ev.location) meta.push(`<span class="badge">📍 ${esc(ev.location)}</span>`);
  if (ev.repeat) meta.push(`<span class="badge">🔁 ${REPEAT_NAMES[ev.repeat]}</span>`);
  if (ev.remind >= 0) meta.push('<span class="badge">🔔</span>');
  div.innerHTML = `
    <div class="ev-icon">${ev.type === 'urlaub' ? '🏖️' : '📅'}</div>
    <div class="item-body">
      <div class="item-title">${esc(ev.title)}</div>
      ${ev.notes ? `<div class="item-notes">${esc(ev.notes)}</div>` : ''}
      <div class="item-meta">${meta.join('')}</div>
    </div>`;
  div.addEventListener('click', () => openEventEditor(ev.id));
  return div;
}
function dayInfoLines(ds) {
  const wrap = document.createElement('div');
  wrap.className = 'day-info';
  const h = holidayOn(ds);
  if (h) wrap.innerHTML += `<div class="info-line holiday">🎉 Feiertag: ${esc(h)}</div>`;
  const s = schoolOn(ds);
  if (s) wrap.innerHTML += `<div class="info-line school">🏫 ${esc(s.name)}${s.start !== s.end ? ` (${fmtShort(s.start)} – ${fmtShort(s.end)})` : ''}</div>`;
  return wrap.children.length ? wrap : null;
}

// Editor für Termine/Urlaube
let evDraft = null, evIsNew = false;
function openEventEditor(id, type = 'termin', presetDate) {
  const ev = id ? events.find(e => e.id === id) : null;
  if (id && !ev) return;
  evIsNew = !ev;
  const d = presetDate || (settings.view === 'calendar' ? calSel : todayStr());
  evDraft = ev ? structuredClone(ev) : normalizeEvent({ id: uid(), type, start: d, end: type === 'urlaub' ? addDays(d, 6) : d,
    allDay: type === 'urlaub', time: type === 'urlaub' ? null : '10:00', endTime: type === 'urlaub' ? null : '11:00',
    remind: type === 'urlaub' ? 1440 : 60 });
  $('eTitle').value = evDraft.title;
  $('eAllDay').checked = evDraft.allDay;
  $('eStart').value = evDraft.start;
  $('eEnd').value = evDraft.end;
  $('eStartTime').value = evDraft.time || '';
  $('eEndTime').value = evDraft.endTime || '';
  $('eLocation').value = evDraft.location;
  $('eNotes').value = evDraft.notes;
  $('eRemind').value = String(evDraft.remind);
  $('eRepeat').value = evDraft.repeat;
  $('btnEventDelete').classList.toggle('hidden', evIsNew);
  updateEventForm();
  $('eventSheet').onclose = () => { evDraft = null; };
  openSheet($('eventSheet'));
  if (evIsNew) setTimeout(() => $('eTitle').focus(), 250);
}
function updateEventForm() {
  const t = evDraft.type;
  document.querySelectorAll('#eType button').forEach(b => b.classList.toggle('active', b.dataset.t === t));
  colorPicker($('eColor'), evDraft.color, c => { evDraft.color = c; }, settings.calColors[t]);
  $('eventSheetTitle').textContent = (evIsNew ? 'Neuer ' : '') + (t === 'urlaub' ? 'Urlaub' : 'Termin');
  $('eTitle').placeholder = t === 'urlaub' ? 'z. B. Sommerurlaub Ostsee' : 'z. B. Zahnarzt';
  $('eAllDayRow').classList.toggle('hidden', t === 'urlaub');
  const allDay = t === 'urlaub' || $('eAllDay').checked;
  document.querySelectorAll('.e-time').forEach(i => i.classList.toggle('hidden', allDay));
  const s = $('eStart').value, e = $('eEnd').value;
  if (s && e && e >= s) {
    const n = daysBetween(s, e) + 1;
    let txt = n > 1 ? `${n} Tage` : '';
    if (t === 'urlaub' && n > 0) {
      // Arbeitstage (Mo–Fr ohne Feiertage) zählen – praktisch für Urlaubsanträge
      let work = 0;
      for (let d = s; d <= e; d = addDays(d, 1)) {
        const wd = parseDate(d).getDay();
        if (wd !== 0 && wd !== 6 && !holidaysOf(+d.slice(0, 4))[d]) work++;
      }
      txt = `${n} Tage · davon ${work} Arbeitstage (Mo–Fr ohne Feiertage)`;
    }
    $('eDuration').textContent = txt;
  } else $('eDuration').textContent = e && s && e < s ? '⚠ Ende liegt vor dem Beginn' : '';
}
$('eType').addEventListener('click', e => {
  const b = e.target.closest('[data-t]');
  if (!b || !evDraft) return;
  evDraft.type = b.dataset.t;
  updateEventForm();
});
['eAllDay', 'eStart', 'eEnd'].forEach(id => $(id).addEventListener('change', () => {
  if (id === 'eStart' && ($('eEnd').value < $('eStart').value || !$('eEnd').value)) $('eEnd').value = $('eStart').value;
  updateEventForm();
}));
$('eStartTime').addEventListener('change', () => {
  // Endzeit automatisch 1 Stunde später, wenn leer oder davor
  const st = $('eStartTime').value;
  if (!st) return;
  if (!$('eEndTime').value || ($('eEnd').value === $('eStart').value && $('eEndTime').value <= st)) {
    const [h, m] = st.split(':').map(Number);
    $('eEndTime').value = `${pad(Math.min(23, h + 1))}:${pad(m)}`;
  }
});
$('btnEventSave').addEventListener('click', async () => {
  const title = $('eTitle').value.trim();
  if (!title) { $('eTitle').focus(); toast('Bitte einen Titel eingeben'); return; }
  if (!$('eStart').value) { toast('Bitte ein Datum wählen'); return; }
  const ev = evDraft;
  ev.title = title;
  ev.allDay = ev.type === 'urlaub' || $('eAllDay').checked;
  ev.start = $('eStart').value;
  ev.end = $('eEnd').value && $('eEnd').value >= ev.start ? $('eEnd').value : ev.start;
  ev.time = ev.allDay ? null : ($('eStartTime').value || null);
  ev.endTime = ev.allDay ? null : ($('eEndTime').value || null);
  ev.location = $('eLocation').value.trim();
  ev.notes = $('eNotes').value.trim();
  const old = events.find(e => e.id === ev.id);
  const newRemind = +$('eRemind').value;
  if (!old || old.start !== ev.start || old.time !== ev.time || old.remind !== newRemind || old.repeat !== $('eRepeat').value) ev.notifiedFor = 0;
  ev.remind = newRemind;
  ev.repeat = $('eRepeat').value;
  const saved = normalizeEvent(structuredClone(ev));
  if (old) Object.assign(old, saved); else events.push(saved);
  await dbPut('events', saved);
  if (saved.remind >= 0) askNotificationPermission();
  closeSheet();
  render();
  checkReminders();
  toast(`${saved.type === 'urlaub' ? 'Urlaub' : 'Termin'} gespeichert ✓`);
});
$('btnEventDelete').addEventListener('click', async () => {
  if (!evDraft) return;
  const ev = events.find(e => e.id === evDraft.id);
  closeSheet();
  if (!ev) return;
  events = events.filter(e => e !== ev);
  await dbDel('events', ev.id);
  render();
  toast(`${ev.type === 'urlaub' ? 'Urlaub' : 'Termin'} gelöscht`, 'Rückgängig', async () => {
    events.push(ev); await dbPut('events', ev); render();
  });
});

// Auswahl „Was anlegen?"
let chooserDate = null;
function openAddChooser(ds) {
  chooserDate = ds;
  $('addChooserTitle').textContent = `Neu für ${dateLabel(ds)}`;
  openSheet($('addChooser'));
}
$('addChooser').addEventListener('click', e => {
  const b = e.target.closest('[data-add]');
  if (!b) return;
  const kind = b.dataset.add, ds = chooserDate;
  closeSheet().then(() => kind === 'todo' ? openEditor(null, ds) : openEventEditor(null, kind, ds));
});

// ---------- Kalender ----------
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
let calMonth = todayStr().slice(0, 7);   // 'YYYY-MM'
let calSel = todayStr();

// Alle Termine eines ToDos im Zeitraum (bei Wiederholungen auch die künftigen)
function occurrences(t, from, to) {
  if (!t.due) return [];
  if (!t.repeat || t.done) return t.due >= from && t.due <= to ? [t.due] : [];
  const out = [];
  let d = t.due, guard = 0;
  while (d <= to && guard++ < 500) {
    if (d >= from) out.push(d);
    d = nextDate(d, t.repeat);
  }
  return out;
}

function renderCalendar(el, list) {
  const [y, m] = calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const offset = (first.getDay() + 6) % 7;               // Montag = 0
  const start = new Date(y, m - 1, 1 - offset);
  const daysInMonth = new Date(y, m, 0).getDate();
  const weeks = Math.ceil((offset + daysInMonth) / 7);
  const from = dateStr(start);
  const to = addDays(from, weeks * 7 - 1);
  const today = todayStr();

  // Termine je Tag sammeln
  const byDay = {};
  for (const t of list) {
    for (const d of occurrences(t, from, to)) {
      (byDay[d] ||= []).push({ t, projected: d !== t.due });
    }
  }
  // Termine/Urlaube je Tag
  const evByDay = {};
  for (const ev of filteredEvents()) {
    for (const o of eventOccurrences(ev, from, to)) {
      for (let d = o.start < from ? from : o.start; d <= o.end && d <= to; d = addDays(d, 1)) (evByDay[d] ||= []).push(o);
    }
  }

  const cal = document.createElement('div');
  cal.className = 'cal';
  let html = `<div class="cal-head">
      <button class="icon-btn" data-cal="-1" aria-label="Voriger Monat">‹</button>
      <div class="cal-nav"><strong>${MONTHS[m - 1]} ${y}</strong></div>
      <div class="cal-nav">
        <button class="small-btn" data-cal="today">Heute</button>
        <button class="icon-btn" data-cal="1" aria-label="Nächster Monat">›</button>
      </div>
    </div><div class="cal-grid">`;
  html += ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(w => `<div class="cal-wd">${w}</div>`).join('');
  for (let i = 0; i < weeks * 7; i++) {
    const ds = addDays(from, i);
    const d = parseDate(ds);
    const entries = byDay[ds] || [];
    const evs = evByDay[ds] || [];
    const late = ds < today && entries.some(e => !e.t.done && !e.projected);
    const hol = holidayOn(ds);
    const cls = ['cal-day',
      ds.slice(0, 7) !== calMonth ? 'other' : '',
      d.getDay() === 0 || d.getDay() === 6 ? 'weekend' : '',
      ds === today ? 'today' : '', ds === calSel ? 'sel' : '', late ? 'late' : '',
      hol ? 'holiday' : '', schoolOn(ds) ? 'school' : '', evs.some(o => o.ev.type === 'urlaub') ? 'vacation' : ''].join(' ');
    const marks = [
      ...evs.filter(o => o.ev.type === 'termin').map(o => `<i class="ev" style="background:${evColor(o.ev)}"></i>`),
      ...entries.map(e => {
        const g = groupById(e.t.groupId);
        const color = e.t.priority === 3 ? 'var(--p3)' : g ? g.color : 'var(--muted)';
        return `<i style="background:${color}" class="${e.t.done || e.projected ? 'faded' : ''}"></i>`;
      })];
    const dots = marks.slice(0, 4).join('') + (marks.length > 4 ? `<em class="more">+${marks.length - 4}</em>` : '');
    const vac = evs.find(o => o.ev.type === 'urlaub');
    html += `<button class="${cls}" data-day="${ds}" ${hol ? `title="${esc(hol)}"` : ''} ${vac ? `style="--vac:${evColor(vac.ev)}"` : ''}><span class="num">${d.getDate()}</span><span class="cal-dots">${dots}</span></button>`;
  }
  html += '</div><div class="cal-legend">';
  if (settings.showHolidays) html += '<span><b style="background:var(--c-holiday)"></b>Feiertag</span>';
  if (settings.showSchool) html += '<span><b style="background:color-mix(in srgb, var(--c-school) 55%, transparent)"></b>Schulferien</span>';
  html += `<span><b style="background:color-mix(in srgb, var(--c-urlaub) 65%, transparent)"></b>Urlaub</span><span><b style="background:var(--c-termin);width:8px;height:8px"></b>Termin</span></div>`;
  cal.innerHTML = html;
  el.appendChild(cal);

  // Liste für den gewählten Tag
  const head = document.createElement('div');
  head.className = 'day-head';
  const dayEntries = (byDay[calSel] || occurrencesForDay(list, calSel))
    .sort((a, b) => a.t.done - b.t.done || (a.t.time || '99').localeCompare(b.t.time || '99') || b.t.priority - a.t.priority);
  const sd = parseDate(calSel);
  const dayEvents = eventsOn(calSel);
  head.innerHTML = `<div class="section-title">${dateLabel(calSel)}${dayDiff(calSel) >= -1 && dayDiff(calSel) <= 2 ? ` · ${WD_SHORT[sd.getDay()]}, ${pad(sd.getDate())}.${pad(sd.getMonth() + 1)}.` : ''} (${dayEntries.length + dayEvents.length})</div>
    <button class="small-btn" id="btnAddForDay">＋ Neu</button>`;
  el.appendChild(head);
  head.querySelector('#btnAddForDay').addEventListener('click', () => openAddChooser(calSel));

  const info = dayInfoLines(calSel);
  if (info) el.appendChild(info);
  dayEvents.forEach(o => el.appendChild(renderEvent(o)));

  if (!dayEntries.length && !dayEvents.length) {
    const p = document.createElement('div');
    p.className = 'day-empty';
    p.textContent = 'Nichts eingetragen. Unten ein ToDo eintippen oder mit „＋ Neu" einen Termin oder Urlaub anlegen.';
    el.appendChild(p);
  }
  for (const e of dayEntries) {
    if (e.projected) {
      const item = renderItem({ ...e.t, due: calSel, subtasks: e.t.subtasks.map(s => ({ ...s, done: false })) });
      item.classList.add('projected');
      item.querySelector('.check').style.visibility = 'hidden';
      el.appendChild(item);
    } else el.appendChild(renderItem(e.t));
  }
}
function occurrencesForDay(list, ds) {
  const out = [];
  for (const t of list) for (const d of occurrences(t, ds, ds)) out.push({ t, projected: d !== t.due });
  return out;
}

$('list').addEventListener('click', e => {
  const nav = e.target.closest('[data-cal]');
  const day = e.target.closest('[data-day]');
  if (nav) {
    if (nav.dataset.cal === 'today') { calSel = todayStr(); calMonth = calSel.slice(0, 7); }
    else shiftMonth(+nav.dataset.cal);
    render();
  } else if (day) {
    calSel = day.dataset.day;
    if (calSel.slice(0, 7) !== calMonth) calMonth = calSel.slice(0, 7);
    render();
  }
});
function shiftMonth(n) {
  const [y, m] = calMonth.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  // Auswahl in den neuen Monat legen (heute, falls dieser Monat, sonst der 1.)
  calSel = todayStr().startsWith(calMonth) ? todayStr() : calMonth + '-01';
}
// Wischen im Kalender wechselt den Monat
let touchX = null, touchY = null;
$('list').addEventListener('touchstart', e => {
  if (settings.view !== 'calendar' || !e.target.closest('.cal')) return;
  touchX = e.touches[0].clientX; touchY = e.touches[0].clientY;
}, { passive: true });
$('list').addEventListener('touchend', e => {
  if (touchX == null) return;
  const dx = e.changedTouches[0].clientX - touchX, dy = e.changedTouches[0].clientY - touchY;
  touchX = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { shiftMonth(dx < 0 ? 1 : -1); render(); }
});

function renderGroupChips() {
  const wrap = $('groupChips');
  const open = todos.filter(t => !t.done);
  let html = `<button class="chip ${settings.group ? '' : 'active'}" data-group="">Alle Gruppen</button>`;
  for (const g of groups) {
    const n = open.filter(t => t.groupId === g.id).length;
    html += `<button class="chip ${settings.group === g.id ? 'active' : ''}" data-group="${g.id}">
      <span class="dot" style="background:${g.color}"></span>${esc(g.emoji)} ${esc(g.name)}${n ? `<span class="count">${n}</span>` : ''}</button>`;
  }
  wrap.innerHTML = html;
}

function renderItem(t) {
  const div = document.createElement('div');
  div.className = `item prio-${t.priority} ${t.done ? 'done' : ''}`;
  div.dataset.id = t.id;

  const meta = [];
  const g = groupById(t.groupId);
  if (g && !settings.group) meta.push(`<span class="badge" style="color:${g.color}">${esc(g.emoji)} ${esc(g.name)}</span>`);
  if (t.due) {
    const now = Date.now(), due = dueTime(t);
    const late = !t.done && (t.time ? due < now : t.due < todayStr());
    const soon = !late && !t.done && due - now < 3 * 3600000 && t.due === todayStr();
    meta.push(`<span class="badge ${late ? 'late' : soon ? 'soon' : ''}">📅 ${dateLabel(t.due)}${t.time ? ' ' + t.time : ''}</span>`);
  }
  if (t.remind >= 0 && t.due && !t.done) meta.push('<span class="badge">🔔</span>');
  if (t.repeat) meta.push(`<span class="badge">🔁 ${REPEAT_NAMES[t.repeat]}</span>`);
  if (t.subtasks.length) {
    const d = t.subtasks.filter(s => s.done).length;
    meta.push(`<span class="badge">☑ ${d}/${t.subtasks.length}</span>`);
  }
  if (t.photos.length > 1) meta.push(`<span class="badge">📷 ${t.photos.length}</span>`);
  if (t.priority === 3) meta.push('<span class="badge" style="color:var(--p3)">‼ Hoch</span>');

  let progress = '';
  if (t.subtasks.length && !t.done) {
    const pct = Math.round(t.subtasks.filter(s => s.done).length / t.subtasks.length * 100);
    progress = `<div class="progress"><div style="width:${pct}%"></div></div>`;
  }

  div.innerHTML = `
    <button class="check" aria-label="Erledigt">${t.done ? '✓' : ''}</button>
    <div class="item-body">
      <div class="item-title">${esc(t.title)}</div>
      ${t.notes ? `<div class="item-notes">${esc(t.notes)}</div>` : ''}
      ${meta.length ? `<div class="item-meta">${meta.join('')}</div>` : ''}
      ${progress}
    </div>`;
  if (t.photos.length) {
    const img = document.createElement('img');
    img.className = 'thumb';
    img.alt = 'Foto';
    photoURL(t.photos[0]).then(u => { img.src = u; });
    div.appendChild(img);
  }
  div.querySelector('.check').addEventListener('click', e => { e.stopPropagation(); toggleDone(t.id, div); });
  div.addEventListener('click', () => openEditor(t.id));
  return div;
}

// ---------- Aktionen ----------
async function toggleDone(id, el) {
  const t = todos.find(x => x.id === id);
  if (!t) return;
  if (navigator.vibrate) navigator.vibrate(15);

  if (!t.done && t.repeat) {
    // Wiederkehrend: auf den nächsten Termin verschieben
    const before = structuredClone(t);
    let next = t.due || todayStr();
    do { next = nextDate(next, t.repeat); } while (next <= todayStr() && t.due);
    t.due = next;
    t.subtasks.forEach(s => s.done = false);
    t.notifiedFor = null;
    await saveTodo(t);
    render();
    toast(`Erledigt! Nächster Termin: ${dateLabel(next)}`, 'Rückgängig', async () => {
      Object.assign(t, before); await saveTodo(t); render();
    });
    return;
  }

  t.done = !t.done;
  t.doneAt = t.done ? Date.now() : null;
  await saveTodo(t);
  if (el && settings.view !== 'done') {
    el.classList.add('done');
    el.querySelector('.check').textContent = t.done ? '✓' : '';
    setTimeout(render, 350);
  } else render();
  if (t.done) toast('Erledigt ✓', 'Rückgängig', async () => {
    t.done = false; t.doneAt = null; await saveTodo(t); render();
  });
}

async function addTodo(data) {
  const t = normalize({ id: uid(), createdAt: Date.now(), ...data });
  todos.push(t);
  await saveTodo(t);
  return t;
}

async function findOrCreateGroup(name) {
  let g = groups.find(x => x.name.toLowerCase() === name.toLowerCase());
  if (!g) {
    g = { id: uid(), name, emoji: '📋', color: COLORS[groups.length % COLORS.length], order: groups.length };
    groups.push(g);
    await dbPut('groups', g);
  }
  return g;
}

async function quickAdd(photoFile) {
  const input = $('quickInput');
  const text = input.value.trim();
  if (!text && !photoFile) return;
  const p = parseQuick(text || 'Foto-Notiz');
  let groupId = settings.group || '';
  if (p.group) groupId = (await findOrCreateGroup(p.group)).id;
  let due = p.due;
  if (!due && settings.view === 'today') due = todayStr();
  if (!due && settings.view === 'calendar') due = calSel;
  const photos = photoFile ? [await storePhoto(photoFile)] : [];
  const t = await addTodo({
    title: p.title, priority: p.priority, groupId, due, time: p.time,
    remind: due ? 0 : -1, photos
  });
  input.value = '';
  if (t.remind >= 0) askNotificationPermission();
  render();
  if (!visibleTodos().includes(t)) {
    toast('Gespeichert unter „Alle"', 'Anzeigen', () => { settings.view = 'all'; settings.group = ''; saveSettings(); render(); });
  }
  const el = document.querySelector(`.item[data-id="${t.id}"]`);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

// ---------- Sheets (Dialoge) mit Zurück-Taste ----------
const sheetStack = [];
function openSheet(el) {
  sheetStack.push(el);
  el.style.zIndex = 50 + sheetStack.length;   // zuletzt geöffnetes Fenster liegt oben
  el.classList.remove('hidden');
  $('sheetBackdrop').classList.remove('hidden');
  history.pushState({ sheet: sheetStack.length }, '');
}
function hideTopSheet() {
  const el = sheetStack.pop();
  if (!el) return;
  el.classList.add('hidden');
  if (el.onclose) { const f = el.onclose; el.onclose = null; f(); }
  if (!sheetStack.length) $('sheetBackdrop').classList.add('hidden');
}
let popWaiters = [];
function closeSheet() {
  if (!sheetStack.length) return Promise.resolve();
  const p = new Promise(r => popWaiters.push(r));
  history.back();
  return p;
}
window.addEventListener('popstate', () => {
  if (!$('viewer').classList.contains('hidden')) { $('viewer').classList.add('hidden'); return; }
  if (sheetStack.length) hideTopSheet();
  popWaiters.splice(0).forEach(r => r());
});
$('sheetBackdrop').addEventListener('click', closeSheet);
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeSheet));

// ---------- Editor ----------
let draft = null;        // Arbeitskopie
let draftIsNew = false;
let draftAddedPhotos = [];

function openEditor(id, presetDue) {
  const t = id ? todos.find(x => x.id === id) : null;
  if (id && !t) return;
  draftIsNew = !t;
  draft = t ? structuredClone(t) : normalize({ id: uid(), groupId: settings.group || '' });
  if (!t && presetDue) { draft.due = presetDue; draft.remind = 0; }
  draftAddedPhotos = [];
  $('sheetTitle').textContent = draftIsNew ? 'Neues ToDo' : 'ToDo bearbeiten';
  $('btnDelete').classList.toggle('hidden', draftIsNew);
  $('fTitle').value = draft.title || '';
  $('fNotes').value = draft.notes;
  fillGroupSelect();
  $('fDate').value = draft.due || '';
  $('fTime').value = draft.time || '';
  $('fRemind').value = String(draft.remind);
  $('fRepeat').value = draft.repeat;
  renderPrio(); renderSubtasks(); renderPhotos();
  const sheet = $('sheet');
  sheet.onclose = () => {
    // Abgebrochen: neu aufgenommene Fotos wieder entfernen
    if (draft && draftAddedPhotos.length) draftAddedPhotos.forEach(p => deletePhotoIfUnused(p, draft.id));
    draft = null;
  };
  openSheet(sheet);
}
function fillGroupSelect() {
  $('fGroup').innerHTML = '<option value="">Ohne Gruppe</option>' +
    groups.map(g => `<option value="${g.id}">${esc(g.emoji)} ${esc(g.name)}</option>`).join('');
  $('fGroup').value = draft.groupId;
}
function renderPrio() {
  document.querySelectorAll('#fPriority button').forEach(b => b.classList.toggle('active', +b.dataset.p === draft.priority));
}
function renderSubtasks() {
  const wrap = $('fSubtasks');
  wrap.innerHTML = '';
  draft.subtasks.forEach((s, i) => {
    const row = document.createElement('div');
    row.className = 'sub' + (s.done ? ' done' : '');
    row.innerHTML = `<input type="checkbox" ${s.done ? 'checked' : ''}><input type="text" value="${esc(s.text)}"><button type="button" aria-label="Entfernen">✕</button>`;
    const [cb, txt, del] = row.children;
    cb.addEventListener('change', () => { s.done = cb.checked; row.classList.toggle('done', s.done); updateSubProgress(); });
    txt.addEventListener('input', () => { s.text = txt.value; });
    del.addEventListener('click', () => { draft.subtasks.splice(i, 1); renderSubtasks(); });
    wrap.appendChild(row);
  });
  updateSubProgress();
}
function updateSubProgress() {
  const n = draft.subtasks.length, d = draft.subtasks.filter(s => s.done).length;
  $('subProgress').textContent = n ? `(${d}/${n})` : '';
}
async function renderPhotos() {
  const wrap = $('fPhotos');
  wrap.innerHTML = '';
  for (const pid of draft.photos) {
    const img = document.createElement('img');
    img.alt = 'Foto';
    img.src = await photoURL(pid);
    img.addEventListener('click', () => openViewer(pid));
    wrap.appendChild(img);
  }
}
function addSubtask() {
  const v = $('fNewSub').value.trim();
  if (!v) return;
  draft.subtasks.push({ id: uid(), text: v, done: false });
  $('fNewSub').value = '';
  renderSubtasks();
  $('fNewSub').focus();
}

async function saveEditor() {
  const title = $('fTitle').value.trim();
  if (!title) { $('fTitle').focus(); toast('Bitte einen Titel eingeben'); return; }
  draft.title = title;
  draft.notes = $('fNotes').value.trim();
  draft.groupId = $('fGroup').value;
  draft.due = $('fDate').value || null;
  draft.time = draft.due ? ($('fTime').value || null) : null;
  draft.remind = +$('fRemind').value;
  draft.repeat = $('fRepeat').value;
  draft.subtasks = draft.subtasks.filter(s => s.text.trim());
  const old = todos.find(x => x.id === draft.id);
  // Erinnerung neu scharf schalten, wenn sich der Zeitpunkt geändert hat
  if (!old || remindTime(old) !== remindTime(draft)) draft.notifiedFor = null;
  // Entfernte Fotos löschen
  const removed = old ? old.photos.filter(p => !draft.photos.includes(p)) : [];
  const saved = structuredClone(draft);
  if (old) Object.assign(old, saved); else todos.push(saved);
  await saveTodo(saved);
  for (const p of removed) await deletePhotoIfUnused(p, saved.id);
  draftAddedPhotos = [];
  if (saved.remind >= 0 && saved.due) askNotificationPermission();
  closeSheet();
  render();
  checkReminders();
}

async function deleteCurrent() {
  if (!draft) return;
  const t = todos.find(x => x.id === draft.id);
  draftAddedPhotos = [];
  closeSheet();
  if (t) deleteTodo(t);
}
async function deleteTodo(t) {
  todos = todos.filter(x => x !== t);
  await dbDel('todos', t.id);
  render();
  let undone = false;
  toast('ToDo gelöscht', 'Rückgängig', async () => {
    undone = true; todos.push(t); await saveTodo(t); render();
  }, async () => {
    if (!undone) for (const p of t.photos) await deletePhotoIfUnused(p, t.id);
  });
}

// ---------- Foto-Ansicht ----------
let viewerPhoto = null;
async function openViewer(pid) {
  viewerPhoto = pid;
  $('viewerImg').src = await photoURL(pid);
  $('viewer').classList.remove('hidden');
  history.pushState({ viewer: 1 }, '');
}
function closeViewer() { if (!$('viewer').classList.contains('hidden')) history.back(); }

// ---------- Gruppen verwalten ----------
let editGroup = null;
function renderGroupList() {
  $('groupList').innerHTML = groups.map((g, i) => `
    <div class="g-row">
      <span class="dot" style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${g.color}"></span>
      <span class="g-name">${esc(g.emoji)} ${esc(g.name)}</span>
      <button data-up="${i}" aria-label="Nach oben" ${i === 0 ? 'disabled style="opacity:.3"' : ''}>▲</button>
      <button data-edit="${g.id}">Bearbeiten</button>
    </div>`).join('') || '<p class="muted">Noch keine Gruppen.</p>';
}
$('groupList').addEventListener('click', async e => {
  const up = e.target.closest('[data-up]');
  const ed = e.target.closest('[data-edit]');
  if (up) {
    const i = +up.dataset.up;
    if (i > 0) {
      [groups[i - 1], groups[i]] = [groups[i], groups[i - 1]];
      for (const [k, g] of groups.entries()) { g.order = k; await dbPut('groups', g); }
      renderGroupList(); render();
    }
  } else if (ed) openGroupEditor(ed.dataset.edit);
});
function openGroupEditor(id) {
  const g = id ? groupById(id) : null;
  editGroup = g ? { ...g } : { id: uid(), name: '', emoji: '📋', color: COLORS[groups.length % COLORS.length], order: groups.length };
  $('groupSheetTitle').textContent = g ? 'Gruppe bearbeiten' : 'Neue Gruppe';
  $('btnGroupDelete').classList.toggle('hidden', !g);
  $('gName').value = editGroup.name;
  renderGroupPickers();
  openSheet($('groupSheet'));
  setTimeout(() => !g && $('gName').focus(), 250);
}
function renderGroupPickers() {
  $('gEmoji').innerHTML = EMOJIS.map(e => `<button type="button" class="${e === editGroup.emoji ? 'active' : ''}" data-e="${e}">${e}</button>`).join('');
  $('gColor').innerHTML = PALETTE.map(c => `<button type="button" class="${c === editGroup.color ? 'active' : ''}" data-c="${c}" style="background:${c}" aria-label="Farbe"></button>`).join('');
}
$('gEmoji').addEventListener('click', e => { const b = e.target.closest('[data-e]'); if (b) { editGroup.emoji = b.dataset.e; renderGroupPickers(); } });
$('gColor').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) { editGroup.color = b.dataset.c; renderGroupPickers(); } });
$('btnGroupSave').addEventListener('click', async () => {
  const name = $('gName').value.trim();
  if (!name) { $('gName').focus(); return; }
  editGroup.name = name;
  const existing = groupById(editGroup.id);
  if (existing) Object.assign(existing, editGroup); else groups.push(editGroup);
  await dbPut('groups', editGroup);
  closeSheet();
  renderGroupList(); render();
  if (draft) {
    if (!existing) draft.groupId = editGroup.id;
    else draft.groupId = $('fGroup').value;
    fillGroupSelect();
  }
});
$('btnGroupDelete').addEventListener('click', async () => {
  const g = groupById(editGroup.id);
  if (!g) return;
  const n = todos.filter(t => t.groupId === g.id).length;
  if (!confirm(`Gruppe „${g.name}" löschen?` + (n ? `\n\nDie ${n} ToDos darin bleiben erhalten (ohne Gruppe).` : ''))) return;
  groups = groups.filter(x => x !== g);
  await dbDel('groups', g.id);
  for (const t of todos.filter(t => t.groupId === g.id)) { t.groupId = ''; await saveTodo(t); }
  if (settings.group === g.id) { settings.group = ''; saveSettings(); }
  closeSheet();
  renderGroupList(); render();
});

// ---------- Erinnerungen ----------
function notifSupported() { return 'Notification' in window; }
async function askNotificationPermission() {
  if (notifSupported() && Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch {}
    updateNotifState();
  }
}
function updateNotifState() {
  const el = $('notifState');
  if (!notifSupported()) { el.textContent = 'Dieser Browser unterstützt keine Benachrichtigungen.'; $('btnNotif').classList.add('hidden'); return; }
  const p = Notification.permission;
  el.textContent = p === 'granted' ? '✅ Benachrichtigungen sind erlaubt.' :
    p === 'denied' ? '⛔ Benachrichtigungen sind blockiert. Bitte in den Handy-Einstellungen für diese App erlauben.' :
    'Noch nicht erlaubt. Tippe unten, damit Erinnerungen als Meldung kommen.';
  $('btnNotif').classList.toggle('hidden', p !== 'default');
}
async function showNotification(title, body, id) {
  const opts = { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: id || uid(), data: { id }, vibrate: [200, 100, 200], requireInteraction: true };
  if (notifSupported() && Notification.permission === 'granted') {
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) { await reg.showNotification(title, opts); return; }
      new Notification(title, opts);
      return;
    } catch {}
  }
}
function banner(text, id) {
  const b = $('banner');
  b.textContent = text;
  b.classList.remove('hidden');
  b.onclick = () => { b.classList.add('hidden'); if (id) openEditor(id); };
  clearTimeout(b._t);
  b._t = setTimeout(() => b.classList.add('hidden'), 8000);
}
async function checkReminders() {
  const now = Date.now();
  const due = todos.filter(t => {
    if (t.done) return false;
    const r = remindTime(t);
    return r != null && r <= now && t.notifiedFor !== r;
  });
  for (const t of due) {
    const r = remindTime(t);
    t.notifiedFor = r;
    await saveTodo(t);
    const when = `${dateLabel(t.due)}${t.time ? ' um ' + t.time : ''}`;
    const body = t.remind > 0 ? `Termin: ${when}` : `Jetzt fällig (${when})`;
    showNotification('🔔 ' + t.title, body, t.id);
    if (document.visibilityState === 'visible') banner(`🔔 ${t.title} – ${body}`, t.id);
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  }
  // Termine & Urlaube
  let evFired = 0;
  for (const ev of events) {
    if (ev.remind < 0) continue;
    for (const o of eventOccurrences(ev, addDays(todayStr(), -2), addDays(todayStr(), 8))) {
      const rt = occStartMs(o) - ev.remind * 60000;
      // nur einmal je Vorkommen, und nicht mehr, wenn der Termin schon vorbei ist
      if (rt > now || rt <= (ev.notifiedFor || 0) || occEndMs(o) < now) continue;
      ev.notifiedFor = rt;
      await dbPut('events', ev);
      evFired++;
      const when = o.start === todayStr() ? 'Heute' : dateLabel(o.start);
      const body = ev.type === 'urlaub'
        ? `Urlaub ab ${when} (${fmtShort(o.start)} – ${fmtShort(o.end)})`
        : `${when}${ev.allDay ? ' (ganztägig)' : ev.time ? ' um ' + ev.time : ''}${ev.location ? ' · ' + ev.location : ''}`;
      const icon = ev.type === 'urlaub' ? '🏖️ ' : '📅 ';
      showNotification(icon + ev.title, body, 'ev-' + ev.id);
      if (document.visibilityState === 'visible') banner(`${icon}${ev.title} – ${body}`);
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    }
  }
  if (due.length || evFired) render();
}

// ---------- Toast ----------
let toastTimer, toastOnEnd;
function toast(text, actionLabel, action, onEnd) {
  if (toastOnEnd) { const f = toastOnEnd; toastOnEnd = null; f(); }
  $('toastText').textContent = text;
  const btn = $('toastAction');
  btn.textContent = actionLabel || '';
  btn.classList.toggle('hidden', !actionLabel);
  btn.onclick = () => { hide(); action && action(); };
  $('toast').classList.remove('hidden');
  toastOnEnd = onEnd || null;
  clearTimeout(toastTimer);
  function hide() {
    $('toast').classList.add('hidden');
    if (toastOnEnd) { const f = toastOnEnd; toastOnEnd = null; f(); }
  }
  toastTimer = setTimeout(hide, 5000);
}

// ---------- Sicherung ----------
const blobToDataURL = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
async function exportData() {
  const photos = [];
  for (const p of await dbAll('photos')) photos.push({ id: p.id, data: await blobToDataURL(p.blob) });
  const data = { app: 'meine-todos', version: 2, exportedAt: new Date().toISOString(), groups, todos, events, photos };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const name = `ToDos_Sicherung_${todayStr()}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  let shared = false;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'ToDo-Sicherung' }); shared = true; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  if (!shared) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  settings.lastBackup = Date.now(); saveSettings(); updateBackupInfo();
  toast(shared ? 'Sicherung geteilt ✓' : 'Sicherung gespeichert (Downloads) ✓');
}
async function importData(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { alert('Diese Datei ist keine gültige Sicherung.'); return; }
  if (data.app !== 'meine-todos' || !Array.isArray(data.todos)) { alert('Diese Datei ist keine Sicherung dieser App.'); return; }
  const evs = Array.isArray(data.events) ? data.events : [];
  if (!confirm(`Sicherung vom ${new Date(data.exportedAt).toLocaleString('de-DE')} wiederherstellen?\n\n${data.todos.length} ToDos, ${evs.length} Termine/Urlaube, ${data.groups.length} Gruppen, ${data.photos.length} Fotos.\n\nACHTUNG: Die aktuellen Daten werden dabei ersetzt.`)) return;
  await dbClear('todos'); await dbClear('groups'); await dbClear('photos'); await dbClear('events');
  for (const e of evs) await dbPut('events', normalizeEvent(e));
  urlCache.forEach(u => URL.revokeObjectURL(u)); urlCache.clear();
  for (const p of data.photos) {
    const blob = await (await fetch(p.data)).blob();
    await dbPut('photos', { id: p.id, blob });
  }
  for (const g of data.groups) await dbPut('groups', g);
  for (const t of data.todos) await dbPut('todos', normalize(t));
  await load();
  render(); renderGroupList();
  toast('Sicherung wiederhergestellt ✓');
}
function updateBackupInfo() {
  $('lastBackup').textContent = settings.lastBackup
    ? 'Letzte Sicherung: ' + new Date(settings.lastBackup).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Noch keine Sicherung erstellt.';
}
function maybeBackupHint() {
  const DAY = 86400000;
  if (todos.length < 5) return;
  if (Date.now() - settings.lastBackup < 14 * DAY) return;
  if (Date.now() - settings.backupHint < 3 * DAY) return;
  settings.backupHint = Date.now(); saveSettings();
  setTimeout(() => toast('Tipp: Lange keine Sicherung gemacht.', 'Jetzt sichern', exportData), 1500);
}

// ---------- Spracheingabe ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let recog = null;
function startSpeech(target) {
  if (!SR) { toast('Spracheingabe wird hier nicht unterstützt. Tipp: Nutze das 🎤 auf der Handy-Tastatur.'); return; }
  if (recog) { recog.stop(); return; }
  recog = new SR();
  recog.lang = 'de-DE';
  recog.interimResults = true;
  recog.maxAlternatives = 1;
  const base = target.value ? target.value.trim() + ' ' : '';
  const btn = $('btnMic');
  btn.classList.add('listening');
  recog.onresult = e => {
    let txt = '';
    for (const r of e.results) txt += r[0].transcript;
    // „Raute Einkauf" → #Einkauf, „Priorität hoch" → !3
    txt = txt.replace(/\b(?:raute|hashtag)\s+(\S+)/gi, '#$1')
             .replace(/\bpriorität\s+hoch\b/gi, '!3').replace(/\bpriorität\s+mittel\b/gi, '!2').replace(/\bpriorität\s+niedrig\b/gi, '!1');
    target.value = base + txt;
  };
  recog.onerror = e => {
    if (e.error === 'not-allowed') toast('Bitte Mikrofon-Zugriff erlauben.');
    else if (e.error === 'network') toast('Spracheingabe braucht eine Internetverbindung.');
  };
  recog.onend = () => { btn.classList.remove('listening'); recog = null; target.focus(); };
  recog.start();
}

// ---------- Ereignisse ----------
$('quickAdd').addEventListener('submit', e => { e.preventDefault(); quickAdd(); });
$('btnMic').addEventListener('click', () => startSpeech($('quickInput')));
$('btnQuickPhoto').addEventListener('click', () => $('quickPhotoInput').click());
$('quickPhotoInput').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) { await quickAdd(f); toast('Foto-ToDo angelegt. Antippen zum Bearbeiten.'); }
});

$('views').addEventListener('click', e => {
  const b = e.target.closest('[data-view]');
  if (!b) return;
  settings.view = b.dataset.view; saveSettings(); render(); scrollTo(0, 0);
});
$('groupChips').addEventListener('click', e => {
  const b = e.target.closest('[data-group]');
  if (!b) return;
  settings.group = b.dataset.group; saveSettings(); render();
});
$('btnSearch').addEventListener('click', () => {
  const s = $('searchInput');
  s.classList.toggle('hidden');
  if (!s.classList.contains('hidden')) s.focus(); else { s.value = ''; render(); }
});
$('searchInput').addEventListener('input', render);

$('btnSort').addEventListener('click', () => {
  document.querySelectorAll('#sortOptions .option').forEach(o => o.classList.toggle('active', o.dataset.sort === settings.sort));
  openSheet($('sortSheet'));
});
$('sortOptions').addEventListener('click', e => {
  const b = e.target.closest('[data-sort]');
  if (!b) return;
  settings.sort = b.dataset.sort; saveSettings();
  closeSheet(); render();
});

$('btnMenu').addEventListener('click', () => {
  renderGroupList(); updateNotifState(); updateBackupInfo(); updateSchoolState();
  $('optHolidays').checked = settings.showHolidays;
  $('optSchool').checked = settings.showSchool;
  openSheet($('menuSheet'));
});
$('optHolidays').addEventListener('change', e => { settings.showHolidays = e.target.checked; saveSettings(); render(); });
$('optSchool').addEventListener('change', e => { settings.showSchool = e.target.checked; saveSettings(); render(); });
$('btnSchoolUpdate').addEventListener('click', async () => {
  $('btnSchoolUpdate').textContent = '↻ Lade …';
  await updateSchoolHolidays(true);
  $('btnSchoolUpdate').textContent = '↻ Schulferien jetzt aktualisieren';
  updateSchoolState(); render();
});
// Design & Farben
const CAL_LABELS = { urlaub: '🏖️ Urlaub', termin: '📅 Termine', holiday: '🎉 Feiertage', school: '🏫 Schulferien' };
function renderDesign() {
  document.querySelectorAll('#dTheme button').forEach(b => b.classList.toggle('active', b.dataset.theme === settings.theme));
  colorPicker($('dAccent'), settings.accent, c => { settings.accent = c; designChanged(); });
  const wrap = $('dCalColors');
  wrap.innerHTML = Object.keys(CAL_LABELS).map(k => `
    <div class="design-row"><span class="lbl"><span class="swatch" style="background:${settings.calColors[k]}"></span>${CAL_LABELS[k]}</span></div>
    <div class="color-pick compact" data-cal-color="${k}"></div>`).join('');
  wrap.querySelectorAll('[data-cal-color]').forEach(el => {
    const k = el.dataset.calColor;
    colorPicker(el, settings.calColors[k], c => {
      settings.calColors[k] = c;
      el.previousElementSibling.querySelector('.swatch').style.background = c;
      designChanged();
    });
  });
  renderDesignPreview();
}
function renderDesignPreview() {
  $('dPreview').innerHTML = `
    <div style="background:color-mix(in srgb, var(--c-urlaub) calc(var(--tint) + 14%), transparent)">Urlaub</div>
    <div style="background:var(--bg)"><span style="color:var(--c-termin)">■</span> Termin</div>
    <div style="background:var(--bg);color:var(--c-holiday);font-weight:800">Feiertag</div>
    <div style="background:color-mix(in srgb, var(--c-school) var(--tint), transparent)">Ferien</div>`;
}
function designChanged() {
  saveSettings(); applyDesign(); render(); renderDesignPreview();
}
$('btnDesign').addEventListener('click', () => { renderDesign(); openSheet($('designSheet')); });
$('dTheme').addEventListener('click', e => {
  const b = e.target.closest('[data-theme]');
  if (!b) return;
  settings.theme = b.dataset.theme;
  designChanged(); renderDesign();
});
$('btnDesignReset').addEventListener('click', () => {
  settings.accent = '#2563eb';
  settings.calColors = { ...DEFAULT_CAL };
  settings.theme = 'auto';
  designChanged(); renderDesign();
  toast('Standardfarben wiederhergestellt');
});

$('btnNewEvent').addEventListener('click', () => closeSheet().then(() => openEventEditor(null, 'termin', todayStr())));
$('btnNewVacation').addEventListener('click', () => closeSheet().then(() => openEventEditor(null, 'urlaub', todayStr())));
$('btnNewGroup').addEventListener('click', () => openGroupEditor(null));
$('btnNotif').addEventListener('click', askNotificationPermission);
$('btnTestNotif').addEventListener('click', async () => {
  await askNotificationPermission();
  if (notifSupported() && Notification.permission === 'granted') showNotification('🔔 Test', 'So sehen deine Erinnerungen aus.');
  banner('🔔 Test – so erscheinen Erinnerungen, wenn die App offen ist.');
});
$('btnExport').addEventListener('click', exportData);
$('btnImport').addEventListener('click', () => $('importInput').click());
$('importInput').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importData(f); });
$('btnClearDone').addEventListener('click', async () => {
  const done = todos.filter(t => t.done);
  if (!done.length) { toast('Keine erledigten ToDos vorhanden.'); return; }
  if (!confirm(`${done.length} erledigte ToDos endgültig löschen?`)) return;
  todos = todos.filter(t => !t.done);
  for (const t of done) {
    await dbDel('todos', t.id);
    for (const p of t.photos) await deletePhotoIfUnused(p, t.id);
  }
  render();
  toast(`${done.length} ToDos gelöscht`);
});

// Editor-Ereignisse
$('btnSheetCancel').addEventListener('click', closeSheet);
$('btnSheetSave').addEventListener('click', saveEditor);
$('btnDelete').addEventListener('click', deleteCurrent);
$('fPriority').addEventListener('click', e => {
  const b = e.target.closest('[data-p]');
  if (b) { draft.priority = +b.dataset.p; renderPrio(); }
});
$('btnClearDate').addEventListener('click', () => { $('fDate').value = ''; $('fTime').value = ''; $('fRemind').value = '-1'; });
document.querySelectorAll('[data-qd]').forEach(b => b.addEventListener('click', () => {
  $('fDate').value = addDays(todayStr(), +b.dataset.qd);
  if ($('fRemind').value === '-1') $('fRemind').value = '0';
}));
$('fDate').addEventListener('change', () => { if ($('fDate').value && $('fRemind').value === '-1') $('fRemind').value = '0'; });
$('btnAddSub').addEventListener('click', addSubtask);
$('fNewSub').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addSubtask(); } });
$('btnNewGroupInline').addEventListener('click', () => openGroupEditor(null));
$('btnAddPhoto').addEventListener('click', () => $('photoInput').click());
$('photoInput').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  for (const f of files) {
    const id = await storePhoto(f);
    draft.photos.push(id);
    draftAddedPhotos.push(id);
  }
  renderPhotos();
});

// Foto-Ansicht
$('btnViewerClose').addEventListener('click', closeViewer);
$('btnViewerDelete').addEventListener('click', () => {
  if (!draft || !viewerPhoto) return;
  if (!confirm('Foto aus diesem ToDo entfernen?')) return;
  draft.photos = draft.photos.filter(p => p !== viewerPhoto);
  closeViewer();
  renderPhotos();
});

// Nachrichten vom Service Worker (Tippen auf Benachrichtigung)
navigator.serviceWorker?.addEventListener('message', e => {
  if (e.data?.type === 'open' && e.data.id) openEditor(e.data.id);
});

// ---------- Start ----------
(async function init() {
  await load();
  render();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  const params = new URLSearchParams(location.search);
  if (params.get('todo')) openEditor(params.get('todo'));
  if (params.get('neu')) $('quickInput').focus();
  if (params.toString()) history.replaceState(null, '', location.pathname);

  checkReminders();
  setInterval(checkReminders, 20000);
  setInterval(() => { if (!sheetStack.length && document.visibilityState === 'visible') render(); }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { checkReminders(); if (!sheetStack.length) render(); }
  });
  maybeBackupHint();
  if (await updateSchoolHolidays(false)) render();
})();
