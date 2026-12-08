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
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('todos', { keyPath: 'id' });
      d.createObjectStore('groups', { keyPath: 'id' });
      d.createObjectStore('photos', { keyPath: 'id' });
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
const settings = Object.assign(
  { view: 'all', sort: 'priority', group: '', lastBackup: 0, backupHint: 0 },
  JSON.parse(localStorage.getItem('todo-settings') || '{}')
);
const saveSettings = () => localStorage.setItem('todo-settings', JSON.stringify(settings));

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
    sections.push({ title: 'Überfällig', cls: 'overdue', items: list.filter(t => t.due < today).sort(cmp) });
    sections.push({ title: 'Heute', items: list.filter(t => t.due === today).sort(cmp) });
  } else if (settings.view === 'upcoming') {
    const byDay = {};
    list.forEach(t => (byDay[t.due] ||= []).push(t));
    Object.keys(byDay).sort().forEach(d => sections.push({ title: dateLabel(d), items: byDay[d].sort(cmp) }));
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
    s.items.forEach(t => el.appendChild(renderItem(t)));
  }
}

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
    const late = ds < today && entries.some(e => !e.t.done && !e.projected);
    const cls = ['cal-day',
      ds.slice(0, 7) !== calMonth ? 'other' : '',
      d.getDay() === 0 || d.getDay() === 6 ? 'weekend' : '',
      ds === today ? 'today' : '', ds === calSel ? 'sel' : '', late ? 'late' : ''].join(' ');
    const dots = entries.slice(0, 4).map(e => {
      const g = groupById(e.t.groupId);
      const color = e.t.priority === 3 ? 'var(--p3)' : g ? g.color : 'var(--muted)';
      return `<i style="background:${color}" class="${e.t.done || e.projected ? 'faded' : ''}"></i>`;
    }).join('') + (entries.length > 4 ? `<em class="more">+${entries.length - 4}</em>` : '');
    html += `<button class="${cls}" data-day="${ds}"><span class="num">${d.getDate()}</span><span class="cal-dots">${dots}</span></button>`;
  }
  html += '</div>';
  cal.innerHTML = html;
  el.appendChild(cal);

  // Liste für den gewählten Tag
  const head = document.createElement('div');
  head.className = 'day-head';
  const dayEntries = (byDay[calSel] || occurrencesForDay(list, calSel))
    .sort((a, b) => a.t.done - b.t.done || (a.t.time || '99').localeCompare(b.t.time || '99') || b.t.priority - a.t.priority);
  const sd = parseDate(calSel);
  head.innerHTML = `<div class="section-title">${dateLabel(calSel)}${dayDiff(calSel) >= -1 && dayDiff(calSel) <= 2 ? ` · ${WD_SHORT[sd.getDay()]}, ${pad(sd.getDate())}.${pad(sd.getMonth() + 1)}.` : ''} (${dayEntries.length})</div>
    <button class="small-btn" id="btnAddForDay">＋ ToDo</button>`;
  el.appendChild(head);
  head.querySelector('#btnAddForDay').addEventListener('click', () => openEditor(null, calSel));

  if (!dayEntries.length) {
    const p = document.createElement('div');
    p.className = 'day-empty';
    p.textContent = 'Keine ToDos an diesem Tag. Unten eintippen, um eins für diesen Tag anzulegen.';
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
function closeSheet() {
  if (sheetStack.length) history.back();
}
window.addEventListener('popstate', () => {
  if (!$('viewer').classList.contains('hidden')) { $('viewer').classList.add('hidden'); return; }
  if (sheetStack.length) hideTopSheet();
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
  $('gColor').innerHTML = COLORS.map(c => `<button type="button" class="${c === editGroup.color ? 'active' : ''}" data-c="${c}" style="background:${c}" aria-label="Farbe"></button>`).join('');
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
  if (due.length) render();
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
  const data = { app: 'meine-todos', version: 1, exportedAt: new Date().toISOString(), groups, todos, photos };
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
  if (!confirm(`Sicherung vom ${new Date(data.exportedAt).toLocaleString('de-DE')} wiederherstellen?\n\n${data.todos.length} ToDos, ${data.groups.length} Gruppen, ${data.photos.length} Fotos.\n\nACHTUNG: Die aktuellen Daten werden dabei ersetzt.`)) return;
  await dbClear('todos'); await dbClear('groups'); await dbClear('photos');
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
  renderGroupList(); updateNotifState(); updateBackupInfo();
  openSheet($('menuSheet'));
});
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
})();
