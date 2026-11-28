/* Junior Steps School System — core
   Offline-first storage (IndexedDB), optional online sync, module registry, login, UI helpers.
   To add a new function to the system, create a file in /modules and call App.register({...}).
   See modules/attendance.js for a complete example. */
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const num = v => Math.round((parseFloat(v) || 0) * 100) / 100;

/* ---------- Default configuration ---------- */
const DEFAULT_LEVELS = [
  ['ECD A', 'primary', 'ECD'], ['ECD B', 'primary', 'ECD'],
  ...[1, 2, 3, 4, 5, 6, 7].map(g => ['Grade ' + g, 'primary', 'Primary']),
  ...[1, 2, 3, 4].map(f => ['Form ' + f, 'secondary', 'O Level']),
  ['Lower 6', 'secondary', 'A Level'], ['Upper 6', 'secondary', 'A Level']
].map(([id, school, stage]) => ({ id, school, stage, streams: ['A', 'B'] }));

const defaultSettings = () => ({
  school: { name: 'Junior Steps Group of Schools', motto: 'Step by step to excellence', address: '', gps: '', phone: '', website: '', emails: [], curriculum: { primary: '', secondary: '' } },
  year: new Date().getFullYear(), term: 1, currency: 'USD',
  levels: DEFAULT_LEVELS,
  fees: {},          // levelId -> [{item, amount}] billed every term
  subjects: {
    primary: ['English', 'Mathematics', 'Shona', 'Science & Technology', 'Social Studies', 'Physical Education & Arts', 'ICT'],
    secondary: ['English Language', 'Mathematics', 'Shona', 'Combined Science', 'History', 'Geography', 'Accounting', 'Computer Science', 'Agriculture']
  },
  grading: {
    primary: [[80, '1', 'Excellent'], [70, '2', 'Very good'], [60, '3', 'Good'], [50, '4', 'Satisfactory'], [40, '5', 'Fair'], [0, '9', 'Needs support']],
    secondary: [[75, 'A', 'Distinction'], [65, 'B', 'Merit'], [50, 'C', 'Credit'], [40, 'D', 'Satisfactory'], [30, 'E', 'Weak'], [0, 'U', 'Ungraded']]
  },
  published: {},     // "2026-T1-primary": true
  users: [],
  counters: { adm: 0, inv: 0, rcpt: 0 },
  sync: { url: '', token: '', last: null },
  disabled: {}       // moduleId -> true
});

/* ---------- Storage ---------- */
const COLLECTIONS = ['students', 'invoices', 'payments', 'results', 'media', 'attendance'];
const DB = {
  idb: null, data: {}, settings: null, timers: {},
  async open() {
    try {
      this.idb = await new Promise((res, rej) => {
        const r = indexedDB.open('junior-steps-sms', 1);
        r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('kv'); d.createObjectStore('blobs'); };
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
    } catch (e) { this.idb = null; console.warn('IndexedDB unavailable — data kept in memory only', e); }
    for (const c of COLLECTIONS) this.data[c] = (await this._get('kv', c)) || [];
    this.settings = Object.assign(defaultSettings(), (await this._get('kv', 'settings')) || {});
    this.persistent = !!this.idb;
    this.device = (await this._get('kv', 'device')) || { code: '', counters: Object.assign({}, this.settings.counters) };
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { }
  },
  _tx(store, mode, fn) {
    if (!this.idb) return Promise.resolve(undefined);
    return new Promise((res, rej) => {
      try { const t = this.idb.transaction(store, mode); const r = fn(t.objectStore(store)); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); }
      catch (e) { rej(e); }
    });
  },
  _get(store, key) { return this._tx(store, 'readonly', s => s.get(key)).catch(() => undefined); },
  _put(store, key, val) { return this._tx(store, 'readwrite', s => s.put(val, key)).catch(e => UI.toast('Could not save: ' + e.message)); },
  flush(key) {
    clearTimeout(this.timers[key]);
    this.timers[key] = setTimeout(() => this._put('kv', key, key === 'settings' ? this.settings : this.data[key]), 150);
    App.emit('change', key);
  },
  saveSettings() { this.settings.updatedAt = Date.now(); this.flush('settings'); },
  all(c) { return (this.data[c] || []).filter(r => !r.deleted); },
  get(c, id) { return this.all(c).find(r => r.id === id); },
  where(c, f) { return this.all(c).filter(f); },
  put(c, rec) {
    const list = this.data[c] || (this.data[c] = []);
    rec.id = rec.id || uid(); rec.updatedAt = Date.now(); rec.createdAt = rec.createdAt || rec.updatedAt;
    if (c === 'students' && !rec.portalCode) rec.portalCode = Portal.newCode();
    const i = list.findIndex(r => r.id === rec.id);
    i >= 0 ? list[i] = rec : list.push(rec);
    this.flush(c); return rec;
  },
  del(c, id) { const r = (this.data[c] || []).find(x => x.id === id); if (r) { for (const k of Object.keys(r)) if (!['id', 'createdAt'].includes(k)) delete r[k]; r.deleted = true; r.updatedAt = Date.now(); this.flush(c); } },
  async putBlob(id, blob) { if (!this.idb) { this.mem = this.mem || {}; this.mem[id] = blob; return; } return this._put('blobs', id, blob); },
  async getBlob(id) { return this.idb ? this._get('blobs', id) : (this.mem || {})[id]; },
  async delBlob(id) { return this._tx('blobs', 'readwrite', s => s.delete(id)).catch(() => { }); },
  /* Numbers (admission, invoice, receipt) are counted per device and carry the device's letter,
     so two devices working offline can never issue the same number. */
  next(counter, prefix) { const d = this.device; d.counters[counter] = (d.counters[counter] || 0) + 1; this.saveDevice(); return prefix + (d.code || '') + String(d.counters[counter]).padStart(5, '0'); },
  saveDevice() { this._put('kv', 'device', this.device); },
  setDeviceCode(code) { this.device.code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3); this.saveDevice(); },
  exportAll() { return { app: 'junior-steps-sms', version: 1, exportedAt: new Date().toISOString(), settings: this.settings, data: this.data }; },
  importAll(obj, merge) {
    if (!obj || obj.app !== 'junior-steps-sms') throw new Error('This is not a Junior Steps backup file');
    for (const c of COLLECTIONS) {
      const incoming = (obj.data && obj.data[c]) || [];
      if (!merge) { this.data[c] = incoming; }
      else {
        const map = new Map((this.data[c] || []).map(r => [r.id, r]));
        for (const r of incoming) { const cur = map.get(r.id); if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) map.set(r.id, r); }
        this.data[c] = [...map.values()];
      }
      this.flush(c);
    }
    if (obj.settings && (!merge || (obj.settings.updatedAt || 0) > (this.settings.updatedAt || 0))) {
      const keepSync = this.settings.sync; this.settings = Object.assign(defaultSettings(), obj.settings); this.settings.sync = keepSync;
    }
    this.saveSettings();
  }
};

/* ---------- Online sync (optional) ----------
   Works with any server that accepts:  POST <url>  (JSON backup body)  and  GET <url> (returns latest JSON backup).
   Records are merged by "updatedAt", so several offline devices can sync safely later. */
const Sync = {
  busy: false,
  async run(quiet) {
    const s = DB.settings.sync; if (!s.url || this.busy) return;
    if (!navigator.onLine) { quiet || UI.toast('You are offline — will sync when back online'); return; }
    this.busy = true; App.status('Syncing…');
    try {
      const h = { 'Content-Type': 'application/json' }; if (s.token) h.Authorization = 'Bearer ' + s.token;
      const r = await fetch(s.url, { headers: h, cache: 'no-store' });
      if (r.ok) { const txt = await r.text(); const o = txt.trim() ? JSON.parse(txt) : null; if (o && o.app) DB.importAll(o, true); }
      const p = await fetch(s.url, { method: 'POST', headers: h, body: JSON.stringify(DB.exportAll()) });
      if (!p.ok) throw new Error('Server answered ' + p.status);
      s.last = new Date().toISOString(); DB.saveSettings(); quiet || UI.toast('Sync complete');
    } catch (e) { quiet || UI.toast('Sync failed: ' + e.message); }
    this.busy = false; App.status(); App.refresh();
  }
};

/* ---------- Parent portal access codes ---------- */
const Portal = {
  newCode() { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let s = ''; const r = new Uint32Array(6); try { crypto.getRandomValues(r); } catch (e) { for (let i = 0; i < 6; i++) r[i] = Math.random() * 1e9; } for (const x of r) s += a[x % a.length]; return s; },
  ensureAll() { for (const s of DB.all('students')) if (!s.portalCode) DB.put('students', s); }
};

/* ---------- Helpers shared by modules ---------- */
const Fmt = {
  money: v => (DB.settings.currency === 'USD' ? '$' : DB.settings.currency + ' ') + num(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  date: d => d ? new Date(d + (String(d).length === 10 ? 'T00:00' : '')).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '',
  age: dob => { if (!dob) return ''; const d = new Date(dob), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a; }
};
const Stu = {
  name: s => s ? `${s.firstName || ''} ${s.surname || ''}`.trim() : 'Unknown',
  level: s => DB.settings.levels.find(l => l.id === (s && s.level)),
  school: s => (Stu.level(s) || {}).school || 'primary',
  active: s => ['New', 'Returning'].includes(s.status),
  label: s => `${Stu.name(s)} · ${s.admNo || ''} · ${s.level || ''}${s.stream ? ' ' + s.stream : ''}`
};
const Fin = {
  billed: id => DB.where('invoices', i => i.studentId === id).reduce((a, i) => a + num(i.total), 0),
  paid: id => DB.where('payments', p => p.studentId === id).reduce((a, p) => a + num(p.amount), 0),
  balance: id => num(Fin.billed(id) - Fin.paid(id)),
  paidUp: id => Fin.balance(id) <= 0,
  feesFor: levelId => DB.settings.fees[levelId] || []
};
const Grade = (school, mark) => {
  if (mark === '' || mark == null || isNaN(mark)) return ['', ''];
  const g = DB.settings.grading[school].find(([min]) => +mark >= min) || ['', '', ''];
  return [g[1], g[2]];
};

/* ---------- UI helpers ---------- */
const UI = {
  toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); },
  modal(title, html, { onOpen, actions = [] } = {}) {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="box" role="dialog" aria-modal="true"><h2>${esc(title)}</h2><div class="mb">${html}</div><div class="acts"></div></div>`;
    const close = () => m.remove();
    const acts = $('.acts', m);
    [...actions, { label: actions.length ? 'Cancel' : 'Close', ghost: true }].forEach(a => {
      const b = document.createElement('button'); b.className = 'btn' + (a.ghost ? ' ghost' : '') + (a.warn ? ' warn' : ''); b.textContent = a.label;
      b.onclick = async () => { if (!a.run || (await a.run(m)) !== false) close(); }; acts.appendChild(b);
    });
    m.addEventListener('click', e => { if (e.target === m) close(); });
    m.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    document.body.appendChild(m); onOpen && onOpen(m); const f = $('input,select,textarea', m); f && f.focus();
    return { el: m, close };
  },
  confirm(title, text, label = 'Yes, continue', warn = true) {
    return new Promise(res => {
      let done = false;
      const m = UI.modal(title, `<p>${esc(text)}</p>`, { actions: [{ label, warn, run: () => { done = true; res(true); } }] });
      const ob = new MutationObserver(() => { if (!m.el.isConnected) { ob.disconnect(); if (!done) res(false); } });
      ob.observe(document.body, { childList: true });
    });
  },
  formData(root) { const o = {}; $$('[name]', root).forEach(el => { o[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim(); }); return o; },
  opts: (list, sel) => list.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(t)}</option>`; }).join(''),
  tabs(root, tabs, current, onPick) {
    const bar = `<div class="tabs" role="tablist">${tabs.map(([id, t]) => `<button role="tab" data-tab="${esc(id)}" class="${id === current ? 'on' : ''}">${esc(t)}</button>`).join('')}</div>`;
    root.insertAdjacentHTML('afterbegin', bar);
    $$('[data-tab]', root).forEach(b => b.onclick = () => onPick(b.dataset.tab));
  },
  print(html) {
    let p = $('#print'); p.innerHTML = html;
    try { window.print(); } catch (e) { UI.toast('Printing is blocked here — open the installed app to print'); }
  },
  download(name, text, type = 'application/json') {
    try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
    catch (e) { UI.toast('Download blocked here — use Copy instead'); }
  },
  schoolHeader() {
    const s = DB.settings.school;
    return `<div class="rhead">${CREST}<div><h3>${esc(s.name)}</h3><div>${esc(s.motto)}</div><small>${esc([s.address, s.phone, s.emails[0], s.website].filter(Boolean).join(' · '))}</small></div></div>`;
  }
};
const CREST = `<svg class="crest" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 2 36 8v12c0 9-7 15-16 18C11 35 4 29 4 20V8z" fill="#f6b400"/><path d="M20 6 32 10.5V20c0 7-5.4 11.8-12 14.2C13.4 31.8 8 27 8 20v-9.5z" fill="#1f3a93"/><path d="M12 27h5v-4h5v-4h5v-4h-3" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

/* ---------- App shell, module registry and events ---------- */
const ROLES = { admin: 'Administrator', bursar: 'Bursar / Accounts', teacher: 'Teacher', clerk: 'Front office' };
const App = {
  modules: [], hooks: { dashboard: [], studentTabs: [] }, listeners: {}, user: null,
  /* Register a module:
     { id, title, icon:'<svg path>', order, roles:['admin',...], render(root, sub) }
     Optional hooks: dashboard(root) adds a card to the dashboard; studentTab:{title, render(root, student)} */
  register(m) {
    this.modules.push(m); this.modules.sort((a, b) => (a.order || 50) - (b.order || 50));
    if (m.dashboard) this.hooks.dashboard.push(m);
    if (m.studentTab) this.hooks.studentTabs.push(m);
  },
  on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
  emit(ev, ...a) { (this.listeners[ev] || []).forEach(f => { try { f(...a); } catch (e) { console.error(e); } }); },
  can(m) { return this.user && !DB.settings.disabled[m.id] && (!m.roles || this.user.role === 'admin' || m.roles.includes(this.user.role)); },
  visible() { return this.modules.filter(m => this.can(m)); },
  go(id, sub) { location.hash = id + (sub ? '-' + sub : ''); },
  async start() {
    await DB.open();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => { });
    addEventListener('online', () => { App.status(); Sync.run(true); }); addEventListener('offline', () => App.status());
    addEventListener('hashchange', () => App.refresh());
    setInterval(() => Sync.run(true), 5 * 60 * 1000);
    try { const u = sessionStorage.getItem('jss-user'); if (u) this.user = DB.settings.users.find(x => x.id === u) || null; } catch (e) { }
    Portal.ensureAll();
    this.refresh();
  },
  status(text) {
    const c = $('#net'); if (!c) return; const on = navigator.onLine;
    c.className = 'chip' + (on ? '' : ' off'); c.innerHTML = `<span class="dot"></span>${esc(text || (on ? 'Online' : 'Offline — saving on this device'))}`;
  },
  refresh() {
    const root = $('#app');
    if (!DB.settings.users.length) return Setup.render(root);
    if (!this.user) return Login.render(root);
    const mods = this.visible();
    const [id, ...rest] = (location.hash.slice(1) || 'dashboard').split('-');
    const mod = mods.find(m => m.id === id) || mods[0];
    root.innerHTML = `<div class="shell"><aside class="side"><div class="brand">${CREST}<div><b>${esc(DB.settings.school.name)}</b><small>School system</small></div></div>
      <nav class="nav">${mods.map(m => `<a href="#${m.id}" class="${m === mod ? 'on' : ''}">${ICON(m.icon || '')}<span>${esc(m.title)}</span></a>`).join('')}</nav>
      <div class="foot">${esc(this.user.name)} · ${esc(ROLES[this.user.role])}<br><a href="#" id="logout" style="color:#fff">Sign out</a></div></aside>
      <div class="main"><header class="top"><h1>${esc(mod.title)}</h1><span class="chip">${DB.settings.year} · Term ${DB.settings.term}</span><span id="net"></span>
      ${DB.persistent ? '' : '<span class="chip off"><span class="dot"></span>Preview: data not kept after closing</span>'}</header>
      <main class="page" id="page"></main></div></div>`;
    $('#logout').onclick = e => { e.preventDefault(); this.user = null; try { sessionStorage.removeItem('jss-user'); } catch (x) { } location.hash = ''; this.refresh(); };
    this.status();
    try { mod.render($('#page'), rest.join('-')); } catch (e) { console.error(e); $('#page').innerHTML = `<div class="card lock">This section hit an error: ${esc(e.message)}</div>`; }
  }
};

async function hashPin(pin) {
  try { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('jss:' + pin)); return 'h:' + [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
  catch (e) { let h = 0; for (const c of 'jss:' + pin) h = (h * 31 + c.charCodeAt(0)) | 0; return 'w:' + h; }
}

const Setup = {
  render(root) {
    root.innerHTML = `<div class="login" style="align-content:center;gap:0"><form class="box" id="setup">${CREST}<h1>Set up the school system</h1>
      <p class="muted">First time on this device. Create the administrator account. You can add bursar, teacher and office accounts later.</p>
      <div class="form"><label class="full">School name<input name="school" value="Junior Steps Group of Schools" required></label>
      <label>Administrator name<input name="name" required placeholder="e.g. Head office"></label>
      <label>PIN (4–8 digits)<input name="pin" inputmode="numeric" pattern="[0-9]{4,8}" required type="password"></label>
      <label>Device letter<input name="dev" value="A" maxlength="3" required pattern="[A-Za-z0-9]{1,3}"></label><p class="muted" style="margin:0;align-self:end;font-size:13px">Give every computer or phone its own letter (A, B, C…). It goes into receipt numbers so they never clash.</p>
      <label class="full"><input type="checkbox" name="demo" style="display:inline;min-height:auto;width:auto"> Load sample learners, fees and results so I can try it out</label></div>
      <div class="acts" style="display:flex;justify-content:flex-end;margin-top:16px"><button class="btn">Start</button></div>
</form>
      <form class="box" id="join" style="margin-top:14px"><h2 style="margin:0 0 6px;font-size:18px">Or join existing school data</h2><p class="muted" style="margin-top:0">Already set up on another computer? Connect to your sync server, or load a backup file.</p>
      <div class="form"><label class="full">Sync server URL<input name="url" type="url" placeholder="https://your-server/api/sync"></label><label>Access token<input name="token" type="password"></label><label>This device's letter<input name="dev" required maxlength="3" pattern="[A-Za-z0-9]{1,3}" placeholder="B, C, D… not used elsewhere"></label>
      <label class="full">…or backup file<input type="file" id="jf" accept=".json,application/json"></label></div>
      <p id="jerr" style="color:var(--bad)"></p><button class="btn ghost">Connect</button></form></div>`;
    $('#setup').onsubmit = async e => {
      e.preventDefault(); const f = UI.formData(e.target);
      DB.settings.school.name = f.school;
      const u = { id: uid(), name: f.name, role: 'admin', pin: await hashPin(f.pin) };
      DB.settings.users.push(u); DB.saveSettings(); DB.setDeviceCode(f.dev);
      if (f.demo && typeof Demo !== 'undefined') Demo.load();
      App.user = u; try { sessionStorage.setItem('jss-user', u.id); } catch (x) { }
      location.hash = 'dashboard'; App.refresh();
    };
    $('#join').onsubmit = async e => {
      e.preventDefault(); const f = UI.formData(e.target), file = $('#jf').files[0], err = $('#jerr');
      try {
        if (!f.dev) throw new Error('Enter a letter for this device');
        if (file) { const o = JSON.parse(await file.text()); if (typeof Settings !== 'undefined') await Settings.restore(o, false); else DB.importAll(o, false); }
        else if (f.url) {
          const h = f.token ? { Authorization: 'Bearer ' + f.token } : {};
          const r = await fetch(f.url, { headers: h, cache: 'no-store' }); if (!r.ok) throw new Error('Server answered ' + r.status);
          DB.importAll(await r.json(), false); DB.settings.sync = { url: f.url, token: f.token, last: new Date().toISOString() }; DB.saveSettings();
        } else throw new Error('Enter a sync URL or choose a backup file');
        if (!DB.settings.users.length) throw new Error('No users found in that data');
        DB.setDeviceCode(f.dev);
        App.refresh();
      } catch (x) { err.textContent = 'Could not connect: ' + x.message; }
    };
  }
};
const Login = {
  render(root) {
    root.innerHTML = `<div class="login"><form class="box" id="login">${CREST}<h1>${esc(DB.settings.school.name)}</h1><p class="muted">Sign in to continue</p>
      <div class="form"><label class="full">User<select name="u">${UI.opts(DB.settings.users.map(u => [u.id, `${u.name} (${ROLES[u.role]})`]))}</select></label>
      <label class="full">PIN<input name="pin" type="password" inputmode="numeric" required autocomplete="current-password"></label></div>
      <p id="err" class="muted" style="color:var(--bad)"></p><button class="btn" style="width:100%">Sign in</button></form></div>`;
    $('#login').onsubmit = async e => {
      e.preventDefault(); const f = UI.formData(e.target); const u = DB.settings.users.find(x => x.id === f.u);
      if (u && u.pin === await hashPin(f.pin)) { App.user = u; try { sessionStorage.setItem('jss-user', u.id); } catch (x) { } App.refresh(); }
      else $('#err').textContent = 'Wrong PIN. Try again.';
    };
  }
};

/* Label table cells for the stacked phone layout */
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    const t = c.closest('table'); c.dataset.l = (t.tHead && t.tHead.rows[0].cells[i] ? t.tHead.rows[0].cells[i].textContent : '');
  }
}).observe(document.documentElement, { childList: true, subtree: true });
