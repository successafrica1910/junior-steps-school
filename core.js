/* Junior Steps School System — app core (version 2)
   - Each staff member signs in with their own username and PIN (first sign-in on a device needs internet).
   - Every change is saved on this device at once and kept in a safe "outbox" until the server confirms it.
     Nothing is removed from the outbox until the server has answered, so work is never lost when offline.
   - The server decides what each person may do; refused changes are kept and shown under Settings → Sync & backup.
   - The screen locks after 10 minutes without use.
   To add a new function, create a file in /modules and call App.register({...}); see modules/attendance.js. */
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rnd = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };
const uid = () => Date.now().toString(36) + Array.from(rnd(6), b => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
const today = () => { const d = new Date(Date.now() + 2 * 3600e3); return d.toISOString().slice(0, 10); }; // Zimbabwe date (UTC+2)
const num = v => Math.round((parseFloat(v) || 0) * 100) / 100;
const API = location.origin + '/api';
const VERSION = '2.0.1';

/* ---------- defaults until the server's settings arrive ---------- */
const DEFAULT_LEVELS = [
  ['ECD A', 'primary', 'ECD'], ['ECD B', 'primary', 'ECD'],
  ...[1, 2, 3, 4, 5, 6, 7].map(g => ['Grade ' + g, 'primary', 'Primary']),
  ...[1, 2, 3, 4].map(f => ['Form ' + f, 'secondary', 'O Level']),
  ['Lower 6', 'secondary', 'A Level'], ['Upper 6', 'secondary', 'A Level']
].map(([id, school, stage]) => ({ id, school, stage, streams: ['A', 'B'] }));
const defaultSettings = () => ({
  school: { name: 'Junior Steps Group of Schools', motto: 'Step by step to excellence', address: '', gps: '', phone: '', website: '', emails: [], curriculum: { primary: '', secondary: '' } },
  year: new Date().getFullYear(), term: 1, currency: 'USD', levels: DEFAULT_LEVELS, fees: {},
  subjects: { primary: ['English', 'Mathematics', 'Shona', 'Science & Technology', 'Social Studies', 'Physical Education & Arts', 'ICT'], secondary: ['English Language', 'Mathematics', 'Shona', 'Combined Science', 'History', 'Geography', 'Accounting', 'Computer Science', 'Agriculture'] },
  grading: { primary: [[80, '1', 'Excellent'], [70, '2', 'Very good'], [60, '3', 'Good'], [50, '4', 'Satisfactory'], [40, '5', 'Fair'], [0, '9', 'Needs support']], secondary: [[75, 'A', 'Distinction'], [65, 'B', 'Merit'], [50, 'C', 'Credit'], [40, 'D', 'Satisfactory'], [30, 'E', 'Weak'], [0, 'U', 'Ungraded']] },
  published: {}, disabled: {}
});
const SETTINGS_KEYS = ['school', 'year', 'term', 'currency', 'levels', 'fees', 'subjects', 'grading', 'published', 'disabled'];

/* ---------- storage on this device ---------- */
const COLLECTIONS = ['students', 'invoices', 'payments', 'results', 'attendance', 'approvals', 'media'];
const DB = {
  idb: null, data: {}, settings: null, meta: { seq: 0, closedThrough: '', lastSync: null }, outbox: [], rejected: [], auth: { users: {} }, device: null, timers: {},
  async open() {
    try {
      this.idb = await new Promise((res, rej) => { const r = indexedDB.open('junior-steps-v2', 1); r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('blobs'); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    } catch (e) { this.idb = null; }
    for (const c of COLLECTIONS) this.data[c] = (await this._get(c)) || [];
    this.settings = Object.assign(defaultSettings(), (await this._get('settings')) || {});
    this.meta = Object.assign(this.meta, (await this._get('meta')) || {});
    this.outbox = (await this._get('outbox')) || [];
    this.rejected = (await this._get('rejected')) || [];
    this.auth = (await this._get('auth')) || { users: {} };
    this.device = (await this._get('device')) || { id: 'dev_' + uid(), code: '', counters: {} };
    this.persistent = !!this.idb;
    try { navigator.storage && navigator.storage.persist && await navigator.storage.persist(); } catch (e) { }
    await this._put('device', this.device);
  },
  _tx(store, mode, fn) {
    if (!this.idb) return Promise.resolve(undefined);
    return new Promise((res, rej) => { try { const t = this.idb.transaction(store, mode); const r = fn(t.objectStore(store)); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); } catch (e) { rej(e); } });
  },
  _get(key, store = 'kv') { return this._tx(store, 'readonly', s => s.get(key)).catch(() => undefined); },
  _put(key, val, store = 'kv') { return this._tx(store, 'readwrite', s => s.put(val, key)).catch(e => { UI.toast('Could not save on this device: ' + e.message); throw e; }); },
  /* the outbox and the record are written in ONE transaction, so a change can never be half-saved */
  async _saveChange(c) { if (!this.idb) return; return new Promise((res, rej) => { const t = this.idb.transaction('kv', 'readwrite'), s = t.objectStore('kv'); if (c) s.put(this.data[c], c); s.put(this.outbox, 'outbox'); t.oncomplete = res; t.onerror = () => rej(t.error); }).catch(e => UI.toast('Could not save on this device: ' + e.message)); },
  flush(key) { clearTimeout(this.timers[key]); this.timers[key] = setTimeout(() => this._put(key, key === 'settings' ? this.settings : key === 'meta' ? this.meta : key === 'auth' ? this.auth : key === 'rejected' ? this.rejected : key === 'device' ? this.device : this.data[key]), 100); },
  all(c) { return (this.data[c] || []).filter(r => !r.deleted); },
  get(c, id) { return this.all(c).find(r => r.id === id); },
  where(c, f) { return this.all(c).filter(f); },
  _local(c, rec) { const list = this.data[c] || (this.data[c] = []); const i = list.findIndex(r => r.id === rec.id); i >= 0 ? list[i] = rec : list.push(rec); },
  queue(op) { op.opId = 'op_' + uid(); op.user = App.user ? App.user.username : ''; op.clientTime = new Date().toISOString(); this.outbox.push(op); return op; },
  put(c, rec) {
    rec.id = rec.id || uid(); rec.updatedAt = Date.now(); rec.createdAt = rec.createdAt || rec.updatedAt;
    if (c === 'students' && !rec.portalCode) rec.portalCode = Portal.newCode();
    if (c === 'invoices') { rec.total = num((rec.items || []).reduce((a, i) => a + num(i.amount), 0)); rec.status = rec.total <= 0 || (rec.items || []).some(i => num(i.amount) < 0) ? 'pending' : 'active'; if (rec.status === 'pending') rec.kind = 'adjustment'; rec.by = App.user.name; }
    if (c === 'payments') { rec.status = 'active'; rec.by = App.user.name; }
    this._local(c, rec);
    if (c !== 'media') this.queue({ kind: 'put', c, rec: JSON.parse(JSON.stringify(rec)) });
    this._saveChange(c); App.emit('change', c); Sync.soon(); return rec;
  },
  del(c, id) {
    const r = (this.data[c] || []).find(x => x.id === id); if (!r) return;
    r.deleted = true; r.updatedAt = Date.now();
    if (c !== 'media') this.queue({ kind: 'del', c, id });
    this._saveChange(c); App.emit('change', c); Sync.soon();
  },
  op(kind, payload) { this.queue({ kind, ...payload }); this._saveChange(); Sync.soon(); },
  saveSettings(keys = SETTINGS_KEYS) { this.settings.updatedAt = Date.now(); this.flush('settings'); const patch = {}; for (const k of keys) patch[k] = JSON.parse(JSON.stringify(this.settings[k])); this.op('settings', { patch }); },
  async putBlob(id, blob) { if (!this.idb) { this.mem = this.mem || {}; this.mem[id] = blob; return; } return this._put(id, blob, 'blobs'); },
  async getBlob(id) { return this.idb ? this._get(id, 'blobs') : (this.mem || {})[id]; },
  async delBlob(id) { return this._tx('blobs', 'readwrite', s => s.delete(id)).catch(() => { }); },
  /* numbers (admission, invoice, receipt) carry this device's letter, given by the server, so they never clash */
  next(counter, prefix) { const d = this.device; d.counters[counter] = (d.counters[counter] || 0) + 1; this._put('device', d); return prefix + (d.code || 'X') + String(d.counters[counter]).padStart(5, '0'); },
  pending() { return this.outbox.length; },
  /* a copy of what is on this device, without passwords, sessions or secrets */
  exportLocal() { return { app: 'junior-steps-device-copy', version: VERSION, exportedAt: new Date().toISOString(), device: this.device.code, settings: this.settings, data: Object.fromEntries(COLLECTIONS.filter(c => c !== 'media').map(c => [c, this.data[c]])), unsynced: this.outbox, refused: this.rejected }; }
};

/* ---------- sign-in ---------- */
async function pbkdf2(pin, saltB64) { const salt = Uint8Array.from(atob(saltB64), c => c.charCodeAt(0)); const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']); const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, key, 256); return btoa(String.fromCharCode(...new Uint8Array(bits))); }
async function api(path, opts = {}, token) {
  const h = { ...(opts.headers || {}) }; if (opts.body && typeof opts.body === 'string') h['Content-Type'] = 'application/json'; if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(API + path, { ...opts, headers: h, cache: 'no-store' });
  let d = {}; try { d = await r.clone().json(); } catch (e) { }
  if (!r.ok) throw Object.assign(new Error(d.error || ('Server answered ' + r.status)), { status: r.status });
  return opts.raw ? r : d;
}
const Auth = {
  async signIn(username, pin) {
    username = String(username || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const cached = DB.auth.users[username];
    try {
      const d = await api('/login', { method: 'POST', body: JSON.stringify({ username, pin, deviceId: DB.device.id, deviceName: navigator.userAgent.slice(0, 60) }) });
      const salt = btoa(String.fromCharCode(...rnd(16)));
      DB.auth.users[username] = { username, id: d.user.id, name: d.user.name, role: d.user.role, token: d.token, mustChange: d.user.mustChange, salt, verifier: await pbkdf2(pin, salt), at: Date.now() };
      DB.device.code = d.device.code; for (const [k, v] of Object.entries(d.device.counters || {})) DB.device.counters[k] = Math.max(DB.device.counters[k] || 0, v); await DB._put('device', DB.device);
      DB.auth.current = username; await DB._put('auth', DB.auth);
      return DB.auth.users[username];
    } catch (e) {
      if (e.status) throw e; // the server answered: wrong PIN, locked, blocked…
      if (!cached) throw new Error('No connection. The first sign-in on this device needs internet.');
      if (await pbkdf2(pin, cached.salt) !== cached.verifier) throw new Error('Wrong PIN.');
      DB.auth.current = username; await DB._put('auth', DB.auth); cached.offline = true; return cached;
    }
  },
  async unlock(pin) { const u = DB.auth.users[DB.auth.current]; return u && await pbkdf2(pin, u.salt) === u.verifier; },
  async signOut() { const u = App.user; if (u && navigator.onLine) { try { await api('/logout', { method: 'POST' }, u.token); } catch (e) { } } if (u) { DB.auth.users[u.username].token = ''; } DB.auth.current = ''; await DB._put('auth', DB.auth); App.user = null; },
  forget() { App.user = null; }
};

/* ---------- sync with the server ---------- */
const Sync = {
  busy: false, t: null,
  soon() { clearTimeout(this.t); this.t = setTimeout(() => this.run(true), 2500); },
  async run(quiet) {
    if (this.busy || !App.user) return; if (!navigator.onLine) { quiet || UI.toast('Offline — your changes are safe on this device and will be sent later'); return; }
    this.busy = true; App.status('Syncing…'); let refused = 0, sent = 0, changed = false;
    try {
      const usersWithWork = [...new Set(DB.outbox.map(o => o.user))].filter(u => u && u !== App.user.username);
      for (const un of [App.user.username, ...usersWithWork]) { // changes are always sent with the session of the person who made them
        const s = DB.auth.users[un]; if (!s || !s.token) continue;
        const batch = DB.outbox.filter(o => o.user === un).slice(0, 400);
        if (!batch.length && un !== App.user.username) continue;
        let d;
        try { d = await api('/sync', { method: 'POST', body: JSON.stringify({ ops: batch, since: DB.meta.seq }) }, s.token); }
        catch (e) { if (e.status === 401 || e.status === 403) { s.token = ''; DB.flush('auth'); if (un === App.user.username) { UI.toast('Your sign-in has expired. Sign in again; your unsent changes are kept.'); App.expired = true; } continue; } throw e; }
        const done = new Set();
        for (const r of d.results) {
          done.add(r.opId); sent++;
          if (!r.ok) {
            refused++; const op = batch.find(o => o.opId === r.opId); DB.rejected.unshift({ at: new Date().toISOString(), reason: r.reason, op });
            if (op && (op.kind === 'put' || op.kind === 'del') && 'current' in r) { // put the server's true record back on this device
              const id = op.kind === 'put' ? op.rec.id : op.id, list = DB.data[op.c] || [];
              if (r.current) DB._local(op.c, r.current); else DB.data[op.c] = list.filter(x => x.id !== id);
              DB.flush(op.c);
            }
          }
        }
        DB.outbox = DB.outbox.filter(o => !done.has(o.opId));
        if (this.apply(d)) changed = true;
        if (un === App.user.username && d.me) { if (d.me.role !== App.user.role || d.me.name !== App.user.name) changed = true; Object.assign(App.user, { role: d.me.role, name: d.me.name, mustChange: d.me.mustChange }); DB.auth.users[un].role = d.me.role; }
        if (d.device) { DB.device.code = d.device.code; for (const [k, v] of Object.entries(d.device.counters || {})) DB.device.counters[k] = Math.max(DB.device.counters[k] || 0, v); DB.flush('device'); }
      }
      DB.rejected = DB.rejected.slice(0, 300); DB.meta.lastSync = new Date().toISOString();
      await DB._saveChange(); DB.flush('meta'); DB.flush('rejected'); DB.flush('auth');
      if (refused) changed = true;
      if (refused) UI.toast(refused + ' change(s) were refused by the server — see Settings → Sync & backup');
      else if (!quiet) UI.toast('Sync complete');
      if (DB.outbox.some(o => o.user === App.user.username)) this.soon();
    } catch (e) { quiet || UI.toast('Sync failed: ' + e.message + '. Your changes are safe on this device.'); }
    this.busy = false; App.status(); App.refresh(true, changed);
  },
  apply(d) {
    const pendingIds = new Set(DB.outbox.filter(o => o.kind === 'put').map(o => o.c + ':' + o.rec.id));
    let changed = false;
    for (const [c, list] of Object.entries(d.changes || {})) { for (const r of list) if (!pendingIds.has(c + ':' + r.id)) { DB._local(c, r); changed = true; } DB.flush(c); }
    if (d.settings && !DB.outbox.some(o => o.kind === 'settings')) { DB.settings = Object.assign(defaultSettings(), d.settings); DB.flush('settings'); changed = true; }
    if (d.meta && d.meta.closedThrough !== DB.meta.closedThrough) { DB.meta.closedThrough = d.meta.closedThrough; changed = true; }
    DB.meta.seq = Math.max(DB.meta.seq, d.seq || 0);
    return changed;
  }
};

/* ---------- parent codes ---------- */
const Portal = { newCode() { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; return Array.from(rnd(6), b => a[b % 31]).join(''); } };

/* ---------- helpers shared by modules ---------- */
const Fmt = {
  money: v => (DB.settings.currency === 'USD' ? '$' : DB.settings.currency + ' ') + num(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  date: d => d ? new Date(d + (String(d).length === 10 ? 'T00:00' : '')).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '',
  time: d => { if (!d) return ''; try { return new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Harare' }) + ' CAT'; } catch (e) { return new Date(d).toLocaleString(); } }, // Zimbabwe time
  age: dob => { if (!dob) return ''; const d = new Date(dob), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a; }
};
const Stu = {
  name: s => s ? `${s.firstName || ''} ${s.surname || ''}`.trim() : 'Unknown',
  level: s => DB.settings.levels.find(l => l.id === (s && s.level)),
  school: s => (Stu.level(s) || {}).school || 'primary',
  active: s => ['New', 'Returning'].includes(s.status),
  label: s => `${Stu.name(s)} · ${s.admNo || ''} · ${s.level || ''}${s.stream ? ' ' + s.stream : ''}`
};
/* only ACTIVE invoices and payments count; pending discounts, rejected and reversed records do not */
const Fin = {
  billed: id => DB.where('invoices', i => i.studentId === id && i.status === 'active').reduce((a, i) => a + num(i.total), 0),
  paid: id => DB.where('payments', p => p.studentId === id && p.status === 'active').reduce((a, p) => a + num(p.amount), 0),
  balance: id => num(Fin.billed(id) - Fin.paid(id)),
  paidUp: id => Fin.balance(id) <= 0,
  feesFor: levelId => DB.settings.fees[levelId] || [],
  statusPill: r => r.status === 'active' ? '' : r.status === 'pending' ? '<span class="pill">Waiting for approval</span>' : r.status === 'reversed' ? '<span class="pill bad">Reversed</span>' : r.status === 'rejected' ? '<span class="pill bad">Not approved</span>' : '',
  flagPill: r => r.flags && r.flags.length ? `<span class="pill bad" title="${esc(r.flags.join('; '))}">${r.reviewed ? 'Checked' : 'Check'}</span>` : ''
};
const Grade = (school, mark) => {
  if (mark === '' || mark == null || isNaN(mark)) return ['', ''];
  const g = DB.settings.grading[school].find(([min]) => +mark >= min) || ['', '', ''];
  return [g[1], g[2]];
};

/* ---------- UI helpers ---------- */
const UI = {
  toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 3500); },
  modal(title, html, { onOpen, actions = [] } = {}) {
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<div class="box" role="dialog" aria-modal="true"><h2>${esc(title)}</h2><div class="mb">${html}</div><div class="acts"></div></div>`;
    const close = () => m.remove(), acts = $('.acts', m);
    [...actions, { label: actions.length ? 'Cancel' : 'Close', ghost: true }].forEach(a => {
      const b = document.createElement('button'); b.className = 'btn' + (a.ghost ? ' ghost' : '') + (a.warn ? ' warn' : ''); b.textContent = a.label;
      b.onclick = async () => { b.disabled = true; try { if (!a.run || (await a.run(m)) !== false) close(); } finally { b.disabled = false; } }; acts.appendChild(b);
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
  ask(title, text, label = 'Send') { // asks for a reason; resolves to the text or null
    return new Promise(res => {
      let done = false;
      const m = UI.modal(title, `<p>${esc(text)}</p><label>Reason<textarea id="askr" style="width:100%" maxlength="300"></textarea></label>`, { actions: [{ label, run: mm => { const v = $('#askr', mm).value.trim(); if (v.length < 5) { UI.toast('Please give a reason (at least 5 characters)'); return false; } done = true; res(v); } }] });
      const ob = new MutationObserver(() => { if (!m.el.isConnected) { ob.disconnect(); if (!done) res(null); } });
      ob.observe(document.body, { childList: true });
    });
  },
  formData(root) { const o = {}; $$('[name]', root).forEach(el => { o[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim(); }); return o; },
  opts: (list, sel) => list.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(t)}</option>`; }).join(''),
  tabs(root, tabs, current, onPick) {
    root.insertAdjacentHTML('afterbegin', `<div class="tabs" role="tablist">${tabs.map(([id, t]) => `<button role="tab" data-tab="${esc(id)}" class="${id === current ? 'on' : ''}">${esc(t)}</button>`).join('')}</div>`);
    $$('[data-tab]', root).forEach(b => b.onclick = () => onPick(b.dataset.tab));
  },
  print(html) { $('#print').innerHTML = html; try { window.print(); } catch (e) { UI.toast('Printing is blocked here — open the installed app to print'); } },
  download(name, data, type = 'application/json') {
    try { const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
    catch (e) { UI.toast('Download blocked here'); }
  },
  safeUrl: u => /^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? u : '',
  schoolHeader() { const s = DB.settings.school; return `<div class="rhead">${CREST}<div><h3>${esc(s.name)}</h3><div>${esc(s.motto)}</div><small>${esc([s.address, s.phone, (s.emails || [])[0], s.website].filter(Boolean).join(' · '))}</small></div></div>`; }
};
const CREST = `<svg class="crest" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 2 36 8v12c0 9-7 15-16 18C11 35 4 29 4 20V8z" fill="#f6b400"/><path d="M20 6 32 10.5V20c0 7-5.4 11.8-12 14.2C13.4 31.8 8 27 8 20v-9.5z" fill="#1f3a93"/><path d="M12 27h5v-4h5v-4h5v-4h-3" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

/* ---------- app shell and module registry ---------- */
const ROLES = { admin: 'Administrator', bursar: 'Bursar / Accounts', teacher: 'Teacher', clerk: 'Front office' };
const App = {
  modules: [], hooks: { dashboard: [], studentTabs: [] }, listeners: {}, user: null, locked: false, last: Date.now(),
  register(m) { this.modules.push(m); this.modules.sort((a, b) => (a.order || 50) - (b.order || 50)); if (m.dashboard) this.hooks.dashboard.push(m); if (m.studentTab) this.hooks.studentTabs.push(m); },
  on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
  emit(ev, ...a) { (this.listeners[ev] || []).forEach(f => { try { f(...a); } catch (e) { console.error(e); } }); },
  can(m) { return this.user && !DB.settings.disabled[m.id] && (!m.roles || this.user.role === 'admin' || m.roles.includes(this.user.role)); },
  is(...roles) { return !!this.user && (this.user.role === 'admin' || roles.includes(this.user.role)); },
  visible() { return this.modules.filter(m => this.can(m)); },
  go(id, sub) { location.hash = id + (sub ? '-' + sub : ''); },
  async start() {
    await DB.open();
    if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') { try { navigator.serviceWorker.register('sw.js'); } catch (e) { } }
    addEventListener('online', () => { App.status(); Sync.run(true); }); addEventListener('offline', () => App.status());
    addEventListener('hashchange', () => App.refresh());
    addEventListener('beforeunload', e => { if (DB.pending() && !navigator.onLine) { e.preventDefault(); e.returnValue = ''; } });
    ['pointerdown', 'keydown', 'touchstart'].forEach(ev => addEventListener(ev, () => { App.last = Date.now(); }, { passive: true }));
    ['input', 'change'].forEach(ev => document.addEventListener(ev, e => { const page = $('#page'); if (page && e.target && e.target.isConnected && page.contains(e.target) && e.target.matches('input,textarea,select') && e.isTrusted !== false) App.dirty = true; }, true));
    document.addEventListener('click', e => { const page = $('#page'); if (page && e.target.closest && e.target.closest('button') && page.contains(e.target)) setTimeout(() => { App.dirty = false; if (App.later) App.refresh(true); }, 400); }, true); // saving or moving on ends typing
    addEventListener('focusout', () => setTimeout(() => { if (App.later && !App.dirty) App.refresh(true); }, 300));
    setInterval(() => { if (App.user && !App.locked && Date.now() - App.last > 10 * 60e3) { App.locked = true; App.refresh(); } }, 30e3);
    setInterval(() => Sync.run(true), 60e3);
    const cur = DB.auth.current && DB.auth.users[DB.auth.current];
    if (cur && cur.token) { App.user = cur; App.locked = true; } // returning to the app: ask for the PIN again
    try { const s = await api('/status'); App.ready = s.ready; } catch (e) { App.ready = true; App.offlineStart = true; }
    this.refresh(); if (App.user && !App.locked) Sync.run(true);
  },
  status(text) { const c = $('#net'); if (!c) return; const on = navigator.onLine, n = DB.pending(); c.className = 'chip' + (on ? '' : ' off'); c.innerHTML = `<span class="dot"></span>${esc(text || (on ? (n ? n + ' change(s) waiting to sync' : 'Online · all saved') : 'Offline — ' + (n ? n + ' change(s) saved here' : 'saving on this device')))}`; },
  editing() { const a = document.activeElement, page = $('#page'); return App.dirty || !!(page && a && page.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); },
  refresh(fromSync, changed) {
    const root = $('#app');
    if (fromSync) { // after a sync: redraw only when something new arrived, and never while the person is typing or a window is open
      if (changed) App.later = true;
      if (!App.later || !App.user || App.locked || $('.modal') || App.editing()) { App.status(); return; }
    }
    App.later = false; App.dirty = false;
    if (!App.ready && !App.user) return Setup.render(root);
    if (!App.user) return Login.render(root);
    if (App.locked) return Lock.render(root);
    if (App.user.mustChange && !App.user.offline) return PinChange.render(root);
    const mods = this.visible();
    const [id, ...rest] = (location.hash.slice(1) || 'dashboard').split('-');
    const mod = mods.find(m => m.id === id) || mods[0];
    root.innerHTML = `<div class="shell"><aside class="side"><div class="brand">${CREST}<div><b>${esc(DB.settings.school.name)}</b><small>School system</small></div></div>
      <nav class="nav">${mods.map(m => `<a href="#${m.id}" class="${m === mod ? 'on' : ''}">${ICON(m.icon || '')}<span>${esc(m.title)}</span></a>`).join('')}</nav>
      <div class="foot">${esc(this.user.name)} · ${esc(ROLES[this.user.role])}<br>Device ${esc(DB.device.code || '?')}<br><a href="#" id="lockme" style="color:#fff">Lock</a> · <a href="#" id="logout" style="color:#fff">Sign out</a></div></aside>
      <div class="main"><header class="top"><h1>${esc(mod.title)}</h1><span class="chip">${DB.settings.year} · Term ${DB.settings.term}</span><span id="net"></span>
      ${App.expired ? '<span class="chip off"><span class="dot"></span>Sign in again to sync</span>' : ''}</header>
      <main class="page" id="page"></main></div></div>`;
    $('#logout').onclick = async e => { e.preventDefault(); if (DB.pending() && !await UI.confirm('Sign out', `${DB.pending()} change(s) are not on the server yet. They stay safe on this device and are sent the next time you sign in here.`, 'Sign out')) return; await Auth.signOut(); location.hash = ''; App.refresh(); };
    $('#lockme').onclick = e => { e.preventDefault(); App.locked = true; App.refresh(); };
    this.status();
    try { mod.render($('#page'), rest.join('-')); App.dirty = false; } catch (e) { console.error(e); $('#page').innerHTML = `<div class="card lock">This section hit an error: ${esc(e.message)}</div>`; }
  }
};

const Setup = {
  render(root) {
    root.innerHTML = `<div class="login"><form class="box" id="setup">${CREST}<h1>Set up the school system</h1>
      <p class="muted">This server has no users yet. Enter the setup code from the server settings (Render → Environment → SETUP_CODE) and create the first administrator.</p>
      <div class="form"><label class="full">Setup code<input name="setupCode" required autocomplete="off"></label>
      <label class="full">School name<input name="school" value="Junior Steps Group of Schools" required></label>
      <label>Your name<input name="name" required></label><label>Username<input name="username" required pattern="[A-Za-z0-9]{3,24}" autocapitalize="none"></label>
      <label>PIN (6–12 digits)<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6,12}" required></label><label>Repeat PIN<input name="pin2" type="password" inputmode="numeric" required></label></div>
      <p id="err" style="color:var(--bad)"></p><button class="btn" style="width:100%">Create administrator</button></form></div>`;
    $('#setup').onsubmit = async e => {
      e.preventDefault(); const f = UI.formData(e.target);
      if (f.pin !== f.pin2) { $('#err').textContent = 'The two PINs do not match.'; return; }
      try { await api('/setup', { method: 'POST', body: JSON.stringify(f) }); App.ready = true; await Auth.signIn(f.username, f.pin).then(u => { App.user = u; }); App.refresh(); Sync.run(true); }
      catch (x) { $('#err').textContent = x.message; }
    };
  }
};
const Login = {
  render(root) {
    const known = Object.values(DB.auth.users);
    root.innerHTML = `<div class="login"><form class="box" id="login">${CREST}<h1>${esc(DB.settings.school.name)}</h1><p class="muted">Sign in with your own username and PIN</p>
      <div class="form"><label class="full">Username<input name="u" required autocapitalize="none" autocomplete="username" list="knownUsers" value="${esc(DB.auth.current || (known[0] || {}).username || '')}"></label>
      <datalist id="knownUsers">${known.map(u => `<option value="${esc(u.username)}">${esc(u.name)}</option>`).join('')}</datalist>
      <label class="full">PIN<input name="pin" type="password" inputmode="numeric" required autocomplete="current-password"></label></div>
      <p id="err" style="color:var(--bad)"></p><button class="btn" style="width:100%">Sign in</button>
      <p class="muted" style="font-size:13px">Forgot your PIN? Ask an administrator to reset it. Never share your PIN — everything you do is recorded under your name.</p>
      ${DB.pending() ? `<p class="muted" style="font-size:13px">${DB.pending()} change(s) on this device are waiting to be sent to the server.</p>` : ''}</form></div>`;
    $('#login').onsubmit = async e => {
      e.preventDefault(); const f = UI.formData(e.target), btn = $('button', e.target); btn.disabled = true; $('#err').textContent = 'Checking…';
      try { App.user = await Auth.signIn(f.u, f.pin); App.locked = false; App.expired = false; App.last = Date.now(); App.refresh(); Sync.run(true); }
      catch (x) { $('#err').textContent = x.message; btn.disabled = false; }
    };
  }
};
const Lock = {
  render(root) {
    root.innerHTML = `<div class="login"><form class="box" id="unlock">${CREST}<h1>Locked</h1><p class="muted">${esc(App.user.name)}, enter your PIN to continue.</p>
      <label>PIN<input name="pin" type="password" inputmode="numeric" required autocomplete="current-password"></label>
      <p id="err" style="color:var(--bad)"></p><button class="btn" style="width:100%">Unlock</button>
      <p style="text-align:center"><a href="#" id="other">Sign in as someone else</a></p></form></div>`;
    let tries = 0;
    $('#unlock').onsubmit = async e => {
      e.preventDefault(); const pin = UI.formData(e.target).pin;
      if (await Auth.unlock(pin)) { App.locked = false; App.last = Date.now(); App.refresh(); Sync.run(true); }
      else if (++tries >= 5) { await Auth.signOut(); App.refresh(); UI.toast('Too many wrong PINs — signed out'); }
      else $('#err').textContent = 'Wrong PIN.';
    };
    $('#other').onclick = e => { e.preventDefault(); App.user = null; App.locked = false; DB.auth.current = ''; App.refresh(); };
  }
};
const PinChange = {
  render(root) {
    root.innerHTML = `<div class="login"><form class="box" id="pc">${CREST}<h1>Choose your own PIN</h1><p class="muted">For safety, set a new PIN that only you know (6–12 digits, not 123456 or 111111).</p>
      <div class="form"><label class="full">Current PIN<input name="old" type="password" inputmode="numeric" required></label>
      <label>New PIN<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6,12}" required></label><label>Repeat new PIN<input name="pin2" type="password" inputmode="numeric" required></label></div>
      <p id="err" style="color:var(--bad)"></p><button class="btn" style="width:100%">Save PIN</button></form></div>`;
    $('#pc').onsubmit = async e => {
      e.preventDefault(); const f = UI.formData(e.target);
      if (f.pin !== f.pin2) { $('#err').textContent = 'The two new PINs do not match.'; return; }
      try { await api('/me/pin', { method: 'POST', body: JSON.stringify({ old: f.old, pin: f.pin }) }, App.user.token); const u = DB.auth.users[App.user.username]; u.mustChange = false; u.verifier = await pbkdf2(f.pin, u.salt); App.user.mustChange = false; await DB._put('auth', DB.auth); UI.toast('PIN changed'); App.refresh(); }
      catch (x) { $('#err').textContent = x.message; }
    };
  }
};

/* label table cells for the stacked phone layout */
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    const t = c.closest('table'); c.dataset.l = (t.tHead && t.tHead.rows[0].cells[i] ? t.tHead.rows[0].cells[i].textContent : '');
  }
}).observe(document.documentElement, { childList: true, subtree: true });
