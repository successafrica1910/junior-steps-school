'use strict';
/* Junior Steps School System — server (version 2, hardened)
   - Every staff member signs in with their own username and PIN; the server checks their role on EVERY change.
   - PINs are stored only on the server, scrambled with scrypt and a unique salt; 5 wrong tries locks the account for 15 minutes.
   - Payments and invoices can never be edited or deleted. Mistakes are fixed by a reversal that a different administrator approves.
   - Discounts / bursaries (negative charges) stay "pending" and do not count until a different administrator approves them.
   - Every accepted or refused change is written to an append-only change log (journal) with the server's time and the user.
   - Money is never refused: suspicious payments (backdated, after the day was closed, duplicate number) are accepted and flagged for review.
   - Storage: journal written and flushed to disk first, then an atomic snapshot; a dated backup is kept every day for 60 days.
   Run locally:  SETUP_CODE=choose-a-code node server.js   then open http://localhost:8080 */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const VERSION = '2.0.0';
const PORT = +process.env.PORT || 8080;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const SETUP_CODE = process.env.SETUP_CODE || '';
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });
const SNAP = path.join(DATA_DIR, 'store.json'), JOURNAL = path.join(DATA_DIR, 'journal.jsonl'), V1 = path.join(DATA_DIR, 'school-data.json');
const ROOT = __dirname, PRIVATE = new Set(['server.js', 'package.json', 'render.yaml', 'test.js']);
const COLS = ['students', 'invoices', 'payments', 'results', 'attendance', 'approvals'];
const ROLES = ['admin', 'bursar', 'teacher', 'clerk'];
const METHODS = ['Cash', 'EcoCash', 'Bank transfer', 'Swipe / card', 'InnBucks', 'Cheque', 'Other'];
const STATUSES = ['New', 'Returning', 'Transferred out', 'Withdrawn', 'Completed'];
const SETTINGS_KEYS = ['school', 'year', 'term', 'currency', 'levels', 'fees', 'subjects', 'grading', 'published', 'disabled'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
const SESSION_DAYS = 30, LOCK_AFTER = 5, LOCK_MIN = 15;

const now = () => new Date().toISOString();
const todayCAT = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10); // Zimbabwe time (UTC+2)
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const rid = (n = 24) => crypto.randomBytes(n).toString('base64url');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const clone = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));

/* ---------- default settings (same as the app) ---------- */
function defaultSettings() {
  const levels = [['ECD A', 'primary', 'ECD'], ['ECD B', 'primary', 'ECD'], ...[1, 2, 3, 4, 5, 6, 7].map(g => ['Grade ' + g, 'primary', 'Primary']),
    ...[1, 2, 3, 4].map(f => ['Form ' + f, 'secondary', 'O Level']), ['Lower 6', 'secondary', 'A Level'], ['Upper 6', 'secondary', 'A Level']]
    .map(([id, school, stage]) => ({ id, school, stage, streams: ['A', 'B'] }));
  return {
    school: { name: 'Junior Steps Group of Schools', motto: 'Step by step to excellence', address: '', gps: '', phone: '', website: '', emails: [], curriculum: { primary: '', secondary: '' } },
    year: new Date().getFullYear(), term: 1, currency: 'USD', levels, fees: {},
    subjects: { primary: ['English', 'Mathematics', 'Shona', 'Science & Technology', 'Social Studies', 'Physical Education & Arts', 'ICT'], secondary: ['English Language', 'Mathematics', 'Shona', 'Combined Science', 'History', 'Geography', 'Accounting', 'Computer Science', 'Agriculture'] },
    grading: { primary: [[80, '1', 'Excellent'], [70, '2', 'Very good'], [60, '3', 'Good'], [50, '4', 'Satisfactory'], [40, '5', 'Fair'], [0, '9', 'Needs support']], secondary: [[75, 'A', 'Distinction'], [65, 'B', 'Merit'], [50, 'C', 'Credit'], [40, 'D', 'Satisfactory'], [30, 'E', 'Weak'], [0, 'U', 'Ungraded']] },
    published: {}, disabled: {}
  };
}
const emptyStore = () => ({ v: 2, meta: { seq: 0, settingsSeq: 0, closedThrough: '', created: now(), ops: {} }, settings: defaultSettings(), users: {}, sessions: {}, devices: {}, data: Object.fromEntries(COLS.map(c => [c, {}])) });

/* ---------- PINs ---------- */
const SCRYPT = { N: 16384, r: 8, p: 1 };
function hashPin(pin) { const salt = crypto.randomBytes(16); return 's1$' + salt.toString('base64') + '$' + crypto.scryptSync(String(pin), salt, 32, SCRYPT).toString('base64'); }
function checkPin(pin, stored) {
  try {
    if (stored && stored.startsWith('s1$')) { const [, s, h] = stored.split('$'); return crypto.timingSafeEqual(crypto.scryptSync(String(pin), Buffer.from(s, 'base64'), 32, SCRYPT), Buffer.from(h, 'base64')); }
    if (stored && stored.startsWith('h:')) { const x = Buffer.from('h:' + sha('jss:' + pin)); const y = Buffer.from(stored); return x.length === y.length && crypto.timingSafeEqual(x, y); } // version 1 PINs, upgraded on first sign-in
  } catch (e) { }
  return false;
}
const pinOk = pin => /^\d{6,12}$/.test(String(pin));

/* ---------- durable storage ---------- */
let S;
function writeAtomic(file, data) { const tmp = file + '.tmp'; const fd = fs.openSync(tmp, 'w'); fs.writeSync(fd, data); fs.fsyncSync(fd); fs.closeSync(fd); fs.renameSync(tmp, file); }
function appendJournal(entries) { if (!entries.length) return; const fd = fs.openSync(JOURNAL, 'a'); fs.writeSync(fd, entries.map(e => JSON.stringify(e)).join('\n') + '\n'); fs.fsyncSync(fd); fs.closeSync(fd); }
function applyEntry(e) {
  if (e.kind === 'rec') S.data[e.c][e.id] = e.after;
  else if (e.kind === 'settings') { S.settings = e.after; S.meta.settingsSeq = e.seq; }
  else if (e.kind === 'meta') Object.assign(S.meta, e.after);
  else if (e.kind === 'user') S.users[e.id] = e.after;
  else if (e.kind === 'device') S.devices[e.id] = e.after;
  if (e.opId) S.meta.ops[e.opId] = { ok: e.kind !== 'reject', reason: e.reason || '', id: e.resId || '' }; // so a change is never applied twice, even after a crash
  if (e.seq > S.meta.seq) S.meta.seq = e.seq;
}
function saveSnap() { writeAtomic(SNAP, JSON.stringify(S)); dailyBackup(); }
function dailyBackup() {
  const f = path.join(BACKUP_DIR, todayCAT() + '.json.gz');
  if (fs.existsSync(f)) return;
  try { writeAtomic(f, zlib.gzipSync(JSON.stringify(S))); const all = fs.readdirSync(BACKUP_DIR).filter(x => /^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(x)).sort(); for (const x of all.slice(0, -60)) fs.unlinkSync(path.join(BACKUP_DIR, x)); } catch (e) { console.error('backup failed', e); }
}
/* commit: journal first (flushed to disk), then apply, then snapshot */
function commit(entries, snap = true) { if (!entries.length) return; for (const e of entries) { e.seq = ++S.meta.seq; e.t = e.t || now(); if (e.after && e.kind === 'rec') e.after._seq = e.seq; } appendJournal(entries); for (const e of entries) applyEntry(e); if (snap) saveSnap(); }
function load() {
  if (fs.existsSync(SNAP)) S = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
  else { S = emptyStore(); if (fs.existsSync(V1)) migrateV1(); writeAtomic(SNAP, JSON.stringify(S)); }
  for (const c of COLS) S.data[c] = S.data[c] || {};
  S.meta.ops = S.meta.ops || {};
  if (fs.existsSync(JOURNAL)) { // replay anything written to the journal but not yet in the snapshot (e.g. after a crash)
    let n = 0; for (const line of fs.readFileSync(JOURNAL, 'utf8').split('\n')) { if (!line.trim()) continue; let e; try { e = JSON.parse(line); } catch (x) { continue; } if (e.seq > S.meta.seq) { applyEntry(e); n++; } }
    if (n) { console.log('Recovered', n, 'changes from the journal'); writeAtomic(SNAP, JSON.stringify(S)); }
  }
}
function migrateV1() { // brings over data from version 1 (single shared token) the first time version 2 starts
  const v = JSON.parse(fs.readFileSync(V1, 'utf8')), st = v.settings || {}, entries = [];
  for (const k of SETTINGS_KEYS) if (st[k] !== undefined) S.settings[k] = st[k];
  for (const u of st.users || []) { if (!u || !u.id) continue; S.users[u.id] = { id: u.id, name: String(u.name || 'User'), username: uname(u.name), role: ROLES.includes(u.role) ? u.role : 'teacher', pin: u.pin, mustChange: true, disabled: false, failed: 0, lockUntil: 0, created: now() }; }
  for (const c of COLS) for (const r of (v.data && v.data[c]) || []) {
    if (!r || !r.id) continue; const rec = clone(r);
    if (c === 'invoices') rec.status = r.deleted ? 'reversed' : (Number(r.total) < 0 ? 'pending' : 'active');
    if (c === 'payments') rec.status = r.deleted ? 'reversed' : 'active';
    rec._migrated = true; rec._seq = ++S.meta.seq; S.data[c][r.id] = rec;
  }
  entries.push({ seq: ++S.meta.seq, t: now(), kind: 'note', note: 'Migrated from version 1', user: 'system' });
  appendJournal(entries); fs.renameSync(V1, V1 + '.migrated-' + Date.now());
}
const uname = n => String(n || 'user').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'user';

/* ---------- small helpers ---------- */
const str = (v, max = 200) => String(v == null ? '' : v).slice(0, max).trim();
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(Date.parse(v));
const money = v => Math.round((Number(v) || 0) * 100) / 100;
const pick = (o, keys, max = 200) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, str(o[k], max)]));
const live = c => Object.values(S.data[c]).filter(r => !r.deleted);
const schoolOf = st => ((S.settings.levels || []).find(l => l.id === st.level) || {}).school || 'primary';
const billed = sid => live('invoices').filter(i => i.studentId === sid && i.status === 'active').reduce((a, i) => a + money(i.total), 0);
const paid = sid => live('payments').filter(p => p.studentId === sid && p.status === 'active').reduce((a, p) => a + money(p.amount), 0);
const balance = sid => money(billed(sid) - paid(sid));
const publicUser = u => ({ id: u.id, name: u.name, username: u.username, role: u.role, disabled: !!u.disabled, mustChange: !!u.mustChange, lastLogin: u.lastLogin || null, created: u.created });
const userEntry = (u, by, note) => ({ kind: 'user', id: u.id, after: u, user: by, note });

/* ---------- rate limiting (per real visitor address) ---------- */
const buckets = new Map();
function limited(key, max, ms) { const t = Date.now(), list = (buckets.get(key) || []).filter(x => t - x < ms); list.push(t); buckets.set(key, list); if (buckets.size > 50000) buckets.clear(); return list.length > max; }
const ipOf = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

/* ---------- sessions ---------- */
function authOf(req) {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.authorization || ''); if (!m) return null;
  const s = S.sessions[sha(m[1])]; if (!s || s.expires < Date.now()) return null;
  const user = S.users[s.userId], device = S.devices[s.deviceId];
  if (!user || user.disabled || !device || device.revoked) return null;
  s.lastSeen = Date.now(); s.expires = Date.now() + SESSION_DAYS * 864e5;
  return { user, device, sess: s, key: sha(m[1]) };
}
function nextDeviceCode() {
  const used = new Set(Object.values(S.devices).map(d => d.code)); const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (const a of L) if (!used.has(a)) return a;
  for (const a of L) for (const b of L) if (!used.has(a + b)) return a + b;
  return 'Z' + rid(2);
}

/* ---------- applying one change from a device ---------- */
const deny = reason => ({ ok: false, reason });
function can(ctx, ...roles) { return ctx.user.role === 'admin' || roles.includes(ctx.user.role); }
function stamp(ctx, rec, existing) { rec.createdAt = existing ? existing.createdAt : now(); rec.createdBy = existing ? existing.createdBy : ctx.user.id; rec.updatedAt = now(); rec.updatedBy = ctx.user.id; rec.device = ctx.device.code; return rec; }
function bumpCounter(ctx, key, number) { const m = /(\d+)$/.exec(String(number || '')); if (!m) return; const d = S.devices[ctx.device.id]; d.counters = d.counters || {}; d.counters[key] = Math.max(d.counters[key] || 0, +m[1]); }

function applyOp(ctx, op, out) {
  const kind = op.kind;
  if (kind === 'put') return putRecord(ctx, op.c, op.rec || {}, out);
  if (kind === 'del') {
    const rec = S.data[op.c] && S.data[op.c][op.id]; if (!rec) return { ok: true };
    if (op.c === 'students' && ctx.user.role !== 'admin') return deny('Only an administrator can delete a learner.');
    if (op.c === 'attendance' && !can(ctx, 'teacher')) return deny('Not allowed.');
    if (!['students', 'attendance'].includes(op.c)) return deny('This record can never be deleted. Request a reversal instead.');
    const after = stamp(ctx, { ...clone(rec), deleted: true }, rec);
    out.push({ kind: 'rec', c: op.c, id: rec.id, before: rec, after, user: ctx.user.id, op: 'delete' }); return { ok: true };
  }
  if (kind === 'request') { // reversal of a payment or invoice
    if (!can(ctx, 'bursar')) return deny('Only the bursar or an administrator can request a reversal.');
    const c = op.what === 'payment' ? 'payments' : op.what === 'invoice' ? 'invoices' : null; if (!c) return deny('Unknown request.');
    const t = S.data[c][op.targetId]; if (!t || t.status !== 'active') return deny('Only an active record can be reversed.');
    if (live('approvals').some(a => a.targetId === t.id && a.status === 'pending')) return deny('A request for this record is already waiting.');
    const reason = str(op.reason, 300); if (reason.length < 5) return deny('Give a reason (at least 5 characters).');
    const id = 'apr_' + rid(9);
    out.push({ kind: 'rec', c: 'approvals', id, after: stamp(ctx, { id, kind: 'reverse-' + op.what, targetId: t.id, studentId: t.studentId, amount: money(op.what === 'payment' ? t.amount : t.total), number: t.receiptNo || t.invNo, reason, status: 'pending', requestedBy: ctx.user.id, requestedByName: ctx.user.name }), user: ctx.user.id, op: 'request' });
    return { ok: true, id };
  }
  if (kind === 'decide') { // approve or reject a waiting request
    if (ctx.user.role !== 'admin') return deny('Only an administrator can approve.');
    const a = S.data.approvals[op.id]; if (!a || a.status !== 'pending') return deny('This request is no longer waiting.');
    if (a.requestedBy === ctx.user.id) return deny('A request must be approved by a different administrator from the person who made it.');
    const yes = op.decision === 'approve', note = str(op.note, 300);
    out.push({ kind: 'rec', c: 'approvals', id: a.id, before: a, after: stamp(ctx, { ...clone(a), status: yes ? 'approved' : 'rejected', decidedBy: ctx.user.id, decidedByName: ctx.user.name, decidedAt: now(), note }, a), user: ctx.user.id, op: yes ? 'approve' : 'reject' });
    const c = a.kind === 'reverse-payment' ? 'payments' : 'invoices', t = S.data[c][a.targetId];
    if (t) {
      let status = t.status;
      if (a.kind === 'adjustment') status = yes ? 'active' : 'rejected';
      else if (yes) status = 'reversed';
      if (status !== t.status) out.push({ kind: 'rec', c, id: t.id, before: t, after: stamp(ctx, { ...clone(t), status, statusBy: ctx.user.id, statusAt: now() }, t), user: ctx.user.id, op: 'status' });
    }
    return { ok: true };
  }
  if (kind === 'settings') {
    const patch = op.patch || {}, keys = Object.keys(patch);
    if (!keys.length) return { ok: true };
    for (const k of keys) {
      if (!SETTINGS_KEYS.includes(k)) return deny('Unknown setting ' + str(k, 30));
      if (ctx.user.role !== 'admin' && !(k === 'school' && ctx.user.role === 'clerk')) return deny('Only an administrator can change settings.');
    }
    const after = { ...clone(S.settings) };
    if (patch.school) { const s = patch.school; after.school = { ...after.school, ...pick(s, ['name', 'motto', 'address', 'gps', 'phone'], 200), website: /^https:\/\/[^\s"'<>]+$/.test(s.website || '') ? str(s.website, 200) : '', emails: (Array.isArray(s.emails) ? s.emails : []).map(e => str(e, 100)).filter(e => /^[^\s@<>"]+@[^\s@<>"]+$/.test(e)).slice(0, 10), curriculum: { primary: str(s.curriculum && s.curriculum.primary, 20000), secondary: str(s.curriculum && s.curriculum.secondary, 20000) } }; }
    if (patch.year !== undefined) { const y = +patch.year; if (!(y >= 2000 && y <= 2100)) return deny('Year out of range.'); after.year = y; }
    if (patch.term !== undefined) { const t = +patch.term; if (![1, 2, 3].includes(t)) return deny('Term must be 1, 2 or 3.'); after.term = t; }
    if (patch.currency !== undefined) after.currency = str(patch.currency, 8);
    if (patch.levels) { if (!Array.isArray(patch.levels) || !patch.levels.length) return deny('Bad classes list.'); after.levels = patch.levels.slice(0, 40).map(l => ({ id: str(l.id, 30), school: l.school === 'secondary' ? 'secondary' : 'primary', stage: str(l.stage, 20), streams: (Array.isArray(l.streams) ? l.streams : ['A']).map(x => str(x, 20)).filter(Boolean).slice(0, 20) })); }
    if (patch.fees) { const f = {}; for (const [lv, items] of Object.entries(patch.fees)) f[str(lv, 30)] = (Array.isArray(items) ? items : []).slice(0, 30).map(i => ({ item: str(i.item, 60), amount: Math.max(0, money(i.amount)) })).filter(i => i.item); after.fees = f; }
    if (patch.subjects) after.subjects = { primary: (patch.subjects.primary || []).map(x => str(x, 60)).filter(Boolean).slice(0, 40), secondary: (patch.subjects.secondary || []).map(x => str(x, 60)).filter(Boolean).slice(0, 40) };
    if (patch.grading) after.grading = { primary: (patch.grading.primary || after.grading.primary).slice(0, 20).map(g => [Number(g[0]) || 0, str(g[1], 10), str(g[2], 40)]), secondary: (patch.grading.secondary || after.grading.secondary).slice(0, 20).map(g => [Number(g[0]) || 0, str(g[1], 10), str(g[2], 40)]) };
    if (patch.published) after.published = Object.fromEntries(Object.entries(patch.published).slice(0, 500).map(([k, v]) => [str(k, 40), !!v]));
    if (patch.disabled) after.disabled = Object.fromEntries(Object.entries(patch.disabled).slice(0, 50).map(([k, v]) => [str(k, 40), !!v]));
    out.push({ kind: 'settings', before: S.settings, after, user: ctx.user.id, op: 'settings', keys }); return { ok: true };
  }
  if (kind === 'dayclose') {
    if (ctx.user.role !== 'admin') return deny('Only an administrator can close a day.');
    if (!isDate(op.date) || op.date > todayCAT()) return deny('Choose today or an earlier date.');
    if (op.date <= S.meta.closedThrough) return deny('That day is already closed.');
    out.push({ kind: 'meta', after: { closedThrough: op.date }, before: { closedThrough: S.meta.closedThrough }, user: ctx.user.id, op: 'dayclose', note: str(op.note, 300) }); return { ok: true };
  }
  if (kind === 'review') { // administrator marks a flagged record as checked
    if (ctx.user.role !== 'admin') return deny('Only an administrator can mark records as reviewed.');
    const rec = S.data[op.c] && S.data[op.c][op.id]; if (!rec || !rec.flags) return deny('Nothing to review.');
    out.push({ kind: 'rec', c: op.c, id: rec.id, before: rec, after: { ...clone(rec), reviewed: { by: ctx.user.id, byName: ctx.user.name, at: now(), note: str(op.note, 300) } }, user: ctx.user.id, op: 'review' }); return { ok: true };
  }
  return deny('Unknown change.');
}

function putRecord(ctx, c, r, out) {
  const id = str(r.id, 40); if (!/^[A-Za-z0-9_-]{6,40}$/.test(id)) return deny('Bad record id.');
  const ex = S.data[c] && S.data[c][id];
  if (c === 'students') {
    if (!can(ctx, 'clerk')) return deny('Only the front office or an administrator can enrol or edit learners.');
    const rec = pick(r, ['firstName', 'surname', 'gender', 'dob', 'idNo', 'admNo', 'enrolDate', 'level', 'stream', 'status', 'boarding', 'prevSchool', 'parentName', 'relation', 'parentPhone', 'parentPhone2', 'parentEmail', 'parentJob', 'address'], 120);
    rec.notes = str(r.notes, 2000); rec.id = id;
    if (!rec.firstName || !rec.surname) return deny('First name and surname are required.');
    if (!(S.settings.levels || []).some(l => l.id === rec.level)) return deny('Unknown grade or form.');
    if (!STATUSES.includes(rec.status)) rec.status = 'New';
    if (rec.admNo && live('students').some(s => s.admNo === rec.admNo && s.id !== id)) return deny('Admission number ' + rec.admNo + ' is already used by another learner.');
    rec.portalCode = /^[A-Z2-9]{6}$/.test(r.portalCode || '') ? r.portalCode : (ex && ex.portalCode) || Array.from(crypto.randomBytes(6), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
    rec.history = (Array.isArray(r.history) ? r.history : []).slice(-30).map(h => ({ year: +h.year || 0, level: str(h.level, 30), stream: str(h.stream, 20), status: str(h.status, 20) }));
    if (ex && ex.deleted) return deny('This learner was deleted.');
    bumpCounter(ctx, 'adm', rec.admNo);
    out.push({ kind: 'rec', c, id, before: ex, after: stamp(ctx, rec, ex), user: ctx.user.id, op: ex ? 'update' : 'create' }); return { ok: true };
  }
  if (c === 'invoices') {
    if (!can(ctx, 'bursar')) return deny('Only the bursar or an administrator can bill learners.');
    if (ex) return deny('Invoices cannot be changed after they are made. Request a reversal instead.');
    const st = S.data.students[r.studentId]; if (!st || st.deleted) return deny('Unknown learner.');
    const items = (Array.isArray(r.items) ? r.items : []).slice(0, 30).map(i => ({ item: str(i.item, 60), amount: money(i.amount) })).filter(i => i.item);
    if (!items.length) return deny('An invoice needs at least one item.');
    if (items.some(i => Math.abs(i.amount) > 100000)) return deny('Amount too large.');
    const total = money(items.reduce((a, i) => a + i.amount, 0));
    const rec = { id, studentId: st.id, items, total, invNo: str(r.invNo, 30), year: +r.year || S.settings.year, term: [1, 2, 3].includes(+r.term) ? +r.term : S.settings.term, date: isDate(r.date) ? r.date : todayCAT(), kind: ['term', 'manual'].includes(r.kind) ? r.kind : 'manual', note: str(r.note, 300), by: ctx.user.name };
    if (rec.kind === 'term' && live('invoices').some(i => i.kind === 'term' && i.studentId === st.id && i.year == rec.year && i.term == rec.term && ['active', 'pending'].includes(i.status))) return deny('This learner is already billed for ' + rec.year + ' Term ' + rec.term + '.');
    const adjustment = total <= 0 || items.some(i => i.amount < 0);
    rec.status = adjustment ? 'pending' : 'active';
    if (adjustment) { rec.kind = 'adjustment'; if (rec.note.length < 5) return deny('A discount or credit needs a reason (at least 5 characters).'); }
    if (rec.invNo && live('invoices').some(i => i.invNo === rec.invNo)) rec.flags = ['Duplicate invoice number'];
    bumpCounter(ctx, 'inv', rec.invNo);
    out.push({ kind: 'rec', c, id, after: stamp(ctx, rec), user: ctx.user.id, op: 'create' });
    if (adjustment) { const aid = 'apr_' + rid(9); out.push({ kind: 'rec', c: 'approvals', id: aid, after: stamp(ctx, { id: aid, kind: 'adjustment', targetId: id, studentId: st.id, amount: total, number: rec.invNo, reason: rec.note, status: 'pending', requestedBy: ctx.user.id, requestedByName: ctx.user.name }), user: ctx.user.id, op: 'request' }); }
    return { ok: true };
  }
  if (c === 'payments') {
    if (!can(ctx, 'bursar')) return deny('Only the bursar or an administrator can record payments.');
    if (ex) return deny('Payments cannot be changed after they are recorded. Request a reversal instead.');
    const st = S.data.students[r.studentId]; if (!st) return deny('Unknown learner.');
    const amount = money(r.amount); if (!(amount > 0 && amount <= 100000)) return deny('The amount must be between 0.01 and 100,000.');
    const today = todayCAT(), date = isDate(r.date) ? r.date : today, flags = [];
    const rec = { id, studentId: st.id, amount, date, method: METHODS.includes(r.method) ? r.method : 'Other', ref: str(r.ref, 60), payer: str(r.payer, 80), note: str(r.note, 300), receiptNo: str(r.receiptNo, 30), year: +r.year || S.settings.year, term: [1, 2, 3].includes(+r.term) ? +r.term : S.settings.term, by: ctx.user.name, status: 'active', receivedAt: now(), clientTime: str(r.clientTime || '', 30) };
    if (!rec.receiptNo) rec.receiptNo = 'RC' + ctx.device.code + rid(4);
    if (live('payments').some(p => p.receiptNo === rec.receiptNo)) flags.push('Duplicate receipt number');
    if (date > addDays(today, 1)) flags.push('Payment date is in the future');
    if (S.meta.closedThrough && date <= S.meta.closedThrough) flags.push('Received after ' + S.meta.closedThrough + ' was closed');
    else if (date < addDays(today, -2)) flags.push('Backdated: payment date ' + date + ', reached the server ' + today);
    if (flags.length) rec.flags = flags;
    bumpCounter(ctx, 'rcpt', rec.receiptNo);
    out.push({ kind: 'rec', c, id, after: stamp(ctx, rec), user: ctx.user.id, op: 'create' }); return { ok: true }; // money is never refused for timing reasons; it is flagged instead
  }
  if (c === 'results') {
    if (!can(ctx, 'teacher')) return deny('Only teachers or an administrator can enter results.');
    const st = S.data.students[r.studentId]; if (!st) return deny('Unknown learner.');
    const year = +r.year, term = +r.term, subject = str(r.subject, 60); if (!year || ![1, 2, 3].includes(term) || !subject) return deny('Year, term and subject are needed.');
    const sch = schoolOf(st), key = year + '-T' + term + '-' + sch;
    const same = Object.values(S.data.results).find(x => x.studentId === st.id && x.year == year && x.term == term && x.subject === subject && !x.deleted);
    const target = ex || same, targetId = target ? target.id : id;
    const rec = { id: targetId, studentId: st.id, year, term, subject, school: sch };
    if (subject === '__remarks') Object.assign(rec, pick(r, ['teacher', 'head', 'nextTerm'], 300));
    else { const m = r.mark === '' || r.mark == null ? '' : Number(r.mark); if (m !== '' && !(m >= 0 && m <= 100)) return deny('Marks must be between 0 and 100.'); rec.mark = m; rec.comment = str(r.comment, 200); }
    if (S.settings.published[key]) {
      if (ctx.user.role !== 'admin') return deny('Results for ' + year + ' Term ' + term + ' are published and locked. Ask an administrator.');
      rec.flags = ['Changed after results were published'];
    }
    rec.by = ctx.user.name;
    out.push({ kind: 'rec', c, id: targetId, before: target, after: stamp(ctx, rec, target), user: ctx.user.id, op: target ? 'update' : 'create' }); return { ok: true, id: targetId };
  }
  if (c === 'attendance') {
    if (!can(ctx, 'teacher', 'clerk')) return deny('Not allowed to take registers.');
    if (!isDate(r.date)) return deny('Bad date.');
    const marks = {}; for (const [sid, v] of Object.entries(r.marks || {}).slice(0, 300)) if (['P', 'L', 'A'].includes(v)) marks[str(sid, 40)] = v;
    const rec = { id, date: r.date, level: str(r.level, 30), stream: str(r.stream, 20), year: +r.year || S.settings.year, term: +r.term || S.settings.term, marks, by: ctx.user.name };
    out.push({ kind: 'rec', c, id, before: ex, after: stamp(ctx, rec, ex), user: ctx.user.id, op: ex ? 'update' : 'create' }); return { ok: true };
  }
  return deny('These records cannot be changed from a device.');
}

/* ---------- parent portal ---------- */
function parentReports(adm, code) {
  const st = live('students').find(x => (x.admNo || '').toLowerCase() === adm.toLowerCase() && (x.portalCode || '').toUpperCase() === code.toUpperCase());
  if (!st) return { error: 'No learner found with that admission number and parent code.' };
  const sch = schoolOf(st), bal = balance(st.id), Set_ = S.settings;
  const head = { school: { name: Set_.school.name, motto: Set_.school.motto }, learner: st.firstName + ' ' + st.surname, admNo: st.admNo, level: st.level, stream: st.stream, currency: Set_.currency };
  if (bal > 0) return { ...head, withheld: true, balance: bal };
  const grade = m => { if (m === '' || m == null) return ['', '']; const g = (Set_.grading[sch] || []).find(([min]) => +m >= min) || []; return [g[1] || '', g[2] || '']; };
  const res = live('results').filter(r => r.studentId === st.id);
  const avgOf = (sid, y, t) => { const r = live('results').filter(x => x.studentId === sid && x.year == y && x.term == t && x.subject !== '__remarks' && x.mark !== '' && x.mark != null); return r.length ? r.reduce((a, x) => a + +x.mark, 0) / r.length : null; };
  const terms = [...new Set(res.map(r => r.year + '|' + r.term))].filter(k => { const [y, t] = k.split('|'); return Set_.published[y + '-T' + t + '-' + sch]; }).sort().reverse();
  const reports = terms.map(k => {
    const [y, t] = k.split('|'), rows = res.filter(r => r.year == y && r.term == t), rem = rows.find(r => r.subject === '__remarks') || {}, avg = avgOf(st.id, y, t);
    const mates = live('students').filter(x => ['New', 'Returning'].includes(x.status) && x.level === st.level && x.stream === st.stream).map(x => [x.id, avgOf(x.id, y, t)]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);
    const pos = mates.findIndex(x => x[0] === st.id);
    return { year: +y, term: +t, school: sch, position: pos < 0 ? '' : (pos + 1) + ' of ' + mates.length, subjects: rows.filter(r => r.subject !== '__remarks').map(r => ({ subject: r.subject, mark: r.mark, grade: grade(r.mark)[0], comment: r.comment || '' })), average: avg == null ? null : Math.round(avg * 10) / 10, overall: grade(avg == null ? '' : Math.round(avg)), teacher: rem.teacher || '', head: rem.head || '', nextTerm: rem.nextTerm || '' };
  });
  return { ...head, reports };
}
function checkReceipt(no, amount) {
  const p = live('payments').find(x => (x.receiptNo || '').toUpperCase() === no.toUpperCase());
  if (!p || Math.abs(money(p.amount) - money(amount)) > 0.004) return { valid: false, message: 'No receipt with that number and amount is recorded by the school. Please contact the school office.' };
  const st = S.data.students[p.studentId] || {};
  return { valid: p.status === 'active', status: p.status, date: p.date, learner: (st.firstName || '').slice(0, 1) + '. ' + (st.surname || ''), message: p.status === 'active' ? 'This receipt is genuine and recorded.' : 'This receipt was reversed by the school. Please contact the school office.' };
}

/* ---------- HTTP ---------- */
function send(res, code, obj, extra = {}) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); }
function body(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    let over = false;
    req.on('data', d => { if (over) return; n += d.length; if (n > max) { over = true; chunks.length = 0; reject(Object.assign(new Error('Too large'), { code: 413 })); } else chunks.push(d); });
    req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
  });
}
async function json(req, max = 20000) { const b = await body(req, max); try { return JSON.parse(b.toString('utf8') || '{}'); } catch (e) { throw Object.assign(new Error('Bad JSON'), { code: 400 }); } }
const SEC = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };

async function route(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname, ip = ipOf(req);
  for (const [k, v] of Object.entries(SEC)) res.setHeader(k, v);
  if (!p.startsWith('/api/')) return serveFile(p, res);
  if (limited('all:' + ip, 600, 60e3)) return send(res, 429, { error: 'Too many requests. Please slow down.' });

  if (p === '/api/status' && req.method === 'GET') return send(res, 200, { version: VERSION, ready: Object.keys(S.users).length > 0, school: S.settings.school.name });

  if (p === '/api/setup' && req.method === 'POST') {
    if (Object.keys(S.users).length) return send(res, 409, { error: 'The system is already set up.' });
    if (limited('setup:' + ip, 10, 15 * 60e3)) return send(res, 429, { error: 'Too many attempts. Wait 15 minutes.' });
    const b = await json(req);
    if (!SETUP_CODE) return send(res, 403, { error: 'Setup is switched off: the server has no SETUP_CODE.' });
    const a = Buffer.from(sha(String(b.setupCode || ''))), c = Buffer.from(sha(SETUP_CODE));
    if (!crypto.timingSafeEqual(a, c)) return send(res, 403, { error: 'Wrong setup code.' });
    if (!pinOk(b.pin)) return send(res, 400, { error: 'The PIN must be 6 to 12 digits.' });
    const id = 'usr_' + rid(9), u = { id, name: str(b.name, 60) || 'Administrator', username: uname(b.username || b.name), role: 'admin', pin: hashPin(b.pin), mustChange: false, disabled: false, failed: 0, lockUntil: 0, created: now() };
    const after = { ...clone(S.settings), school: { ...S.settings.school, name: str(b.school, 120) || S.settings.school.name } };
    commit([userEntry(u, 'setup', 'First administrator created'), { kind: 'settings', after, user: id, op: 'setup' }]);
    return send(res, 200, { ok: true, username: u.username });
  }

  if (p === '/api/login' && req.method === 'POST') {
    const b = await json(req), username = uname(b.username);
    if (limited('login:' + ip, 30, 15 * 60e3)) return send(res, 429, { error: 'Too many sign-in attempts from this connection. Wait 15 minutes.' });
    const u = Object.values(S.users).find(x => x.username === username);
    if (!u || u.disabled) { checkPin('000000', 's1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='); return send(res, 401, { error: 'Wrong username or PIN.' }); }
    if (u.lockUntil > Date.now()) return send(res, 423, { error: 'This account is locked after too many wrong PINs. Try again after ' + new Date(u.lockUntil + 2 * 3600e3).toISOString().slice(11, 16) + ' (Zimbabwe time) or ask an administrator.' });
    if (!checkPin(b.pin, u.pin)) {
      const fails = (u.failed || 0) + 1, after = { ...u, failed: fails >= LOCK_AFTER ? 0 : fails, lockUntil: fails >= LOCK_AFTER ? Date.now() + LOCK_MIN * 60e3 : 0 };
      commit([userEntry(after, 'system', fails >= LOCK_AFTER ? 'Locked after ' + LOCK_AFTER + ' wrong PINs from ' + ip : 'Wrong PIN from ' + ip)]);
      return send(res, 401, { error: fails >= LOCK_AFTER ? 'Too many wrong PINs. The account is locked for ' + LOCK_MIN + ' minutes.' : 'Wrong username or PIN.' });
    }
    const after = { ...u, failed: 0, lockUntil: 0, lastLogin: now() };
    if (u.pin.startsWith('h:')) { after.pin = hashPin(b.pin); after.mustChange = true; }
    if (!pinOk(b.pin)) after.mustChange = true;
    const deviceId = /^[A-Za-z0-9_-]{8,40}$/.test(b.deviceId || '') ? b.deviceId : 'dev_' + rid(9);
    let d = S.devices[deviceId], entries = [userEntry(after, after.id, 'Signed in from ' + ip)];
    if (d && d.revoked) return send(res, 403, { error: 'This device has been blocked by an administrator.' });
    if (!d) { d = { id: deviceId, code: nextDeviceCode(), name: str(b.deviceName, 60) || 'Device', firstSeen: now(), counters: {}, revoked: false }; }
    d = { ...d, lastSeen: now(), lastUser: u.id }; entries.push({ kind: 'device', id: deviceId, after: d, user: u.id });
    const token = rid(32); S.sessions[sha(token)] = { userId: u.id, deviceId, created: Date.now(), lastSeen: Date.now(), expires: Date.now() + SESSION_DAYS * 864e5 };
    commit(entries);
    return send(res, 200, { token, user: publicUser(after), device: { id: deviceId, code: d.code, counters: d.counters || {} } });
  }

  if (p === '/api/parent' && req.method === 'POST') {
    const b = await json(req, 2000), adm = str(b.adm, 30), code = str(b.code, 12);
    if (limited('parent:' + ip, 20, 10 * 60e3) || limited('parent-adm:' + adm.toLowerCase(), 10, 30 * 60e3)) return send(res, 429, { error: 'Too many attempts. Please wait a while and try again.' });
    if (!adm || !code) return send(res, 200, { error: 'Enter the admission number and parent code.' });
    return send(res, 200, parentReports(adm, code));
  }
  if (p === '/api/receipt' && req.method === 'POST') {
    const b = await json(req, 2000);
    if (limited('receipt:' + ip, 20, 10 * 60e3)) return send(res, 429, { error: 'Too many attempts. Please wait a while and try again.' });
    if (!str(b.receiptNo, 30)) return send(res, 200, { valid: false, message: 'Enter the receipt number and amount.' });
    return send(res, 200, checkReceipt(str(b.receiptNo, 30), b.amount));
  }

  /* everything below needs a signed-in staff member */
  const ctx = authOf(req);
  if (!ctx) return send(res, 401, { error: 'Please sign in again.' });
  const admin = ctx.user.role === 'admin';

  if (p === '/api/logout' && req.method === 'POST') { delete S.sessions[ctx.key]; saveSnap(); return send(res, 200, { ok: true }); }

  if (p === '/api/sync' && req.method === 'POST') {
    const b = await json(req, 8e6), ops = Array.isArray(b.ops) ? b.ops.slice(0, 1000) : [], since = Math.max(0, +b.since || 0), results = [], entries = [];
    for (const op of ops) {
      const opId = str(op && op.opId, 60);
      if (!opId) { results.push({ opId, ok: false, reason: 'Missing change id.' }); continue; }
      if (S.meta.ops[opId]) { results.push({ opId, ...S.meta.ops[opId], repeat: true }); continue; } // already applied: never applied twice
      const out = []; let r;
      try { r = applyOp(ctx, op, out); } catch (e) { console.error(e); r = deny('Server error.'); }
      if (r.ok) { if (out.length) { out[out.length - 1].opId = opId; out[out.length - 1].resId = r.id || ''; } else out.push({ kind: 'note', opId, user: ctx.user.id, note: 'no change' }); commit(out, false); entries.push(...out); } else commit([{ kind: 'reject', user: ctx.user.id, device: ctx.device.code, op: op.kind, c: str(op.c, 20), id: str(op.rec && op.rec.id || op.id || op.targetId, 40), reason: r.reason, opId }], false);
      S.meta.ops[opId] = { ok: r.ok, reason: r.reason || '', id: r.id || '' };
      const res1 = { opId, ok: r.ok, reason: r.reason || '', id: r.id || '' };
      if (!r.ok && (op.kind === 'put' || op.kind === 'del') && S.data[op.c]) res1.current = S.data[op.c][str((op.rec && op.rec.id) || op.id, 40)] || null; // the true record, so the device can undo the refused change
      results.push(res1);
    }
    const keys = Object.keys(S.meta.ops); if (keys.length > 50000) for (const k of keys.slice(0, keys.length - 40000)) delete S.meta.ops[k];
    const changes = {}; for (const c of COLS) { const list = Object.values(S.data[c]).filter(r => (r._seq || 0) > since); if (list.length) changes[c] = list; }
    if (ops.length) saveSnap();
    return send(res, 200, { results, changes, settings: S.meta.settingsSeq > since ? S.settings : null, meta: { closedThrough: S.meta.closedThrough }, seq: S.meta.seq, me: publicUser(ctx.user), device: { code: ctx.device.code, counters: ctx.device.counters || {} }, serverTime: now() });
  }

  if (p === '/api/me/pin' && req.method === 'POST') {
    const b = await json(req);
    if (!checkPin(b.old, ctx.user.pin)) return send(res, 403, { error: 'Your current PIN is wrong.' });
    if (!pinOk(b.pin)) return send(res, 400, { error: 'The new PIN must be 6 to 12 digits.' });
    if (/^(\d)\1+$/.test(b.pin) || '01234567890123'.includes(b.pin) || '98765432109876'.includes(b.pin)) return send(res, 400, { error: 'Choose a PIN that is harder to guess (not repeated or running digits).' });
    commit([userEntry({ ...ctx.user, pin: hashPin(b.pin), mustChange: false }, ctx.user.id, 'Changed own PIN')]);
    for (const [k, s] of Object.entries(S.sessions)) if (s.userId === ctx.user.id && k !== ctx.key) delete S.sessions[k];
    saveSnap(); return send(res, 200, { ok: true });
  }

  if (p === '/api/users' && req.method === 'GET') { if (!admin) return send(res, 403, { error: 'Administrators only.' }); return send(res, 200, { users: Object.values(S.users).map(publicUser) }); }
  if (p === '/api/users' && req.method === 'POST') {
    if (!admin) return send(res, 403, { error: 'Administrators only.' });
    const b = await json(req), username = uname(b.username || b.name);
    if (!ROLES.includes(b.role)) return send(res, 400, { error: 'Choose a role.' });
    if (!pinOk(b.pin)) return send(res, 400, { error: 'The starting PIN must be 6 to 12 digits.' });
    if (Object.values(S.users).some(u => u.username === username)) return send(res, 409, { error: 'That username is taken.' });
    const u = { id: 'usr_' + rid(9), name: str(b.name, 60), username, role: b.role, pin: hashPin(b.pin), mustChange: true, disabled: false, failed: 0, lockUntil: 0, created: now() };
    if (!u.name) return send(res, 400, { error: 'Enter a name.' });
    commit([userEntry(u, ctx.user.id, 'User created')]); return send(res, 200, { user: publicUser(u) });
  }
  const um = /^\/api\/users\/([A-Za-z0-9_-]+)$/.exec(p);
  if (um && req.method === 'POST') {
    if (!admin) return send(res, 403, { error: 'Administrators only.' });
    const u = S.users[um[1]]; if (!u) return send(res, 404, { error: 'No such user.' });
    const b = await json(req), after = { ...u }, notes = [];
    if (b.role !== undefined) { if (!ROLES.includes(b.role)) return send(res, 400, { error: 'Bad role.' }); after.role = b.role; notes.push('role ' + b.role); }
    if (b.disabled !== undefined) { after.disabled = !!b.disabled; notes.push(after.disabled ? 'disabled' : 'enabled'); }
    if (b.pin !== undefined) { if (!pinOk(b.pin)) return send(res, 400, { error: 'The PIN must be 6 to 12 digits.' }); after.pin = hashPin(b.pin); after.mustChange = true; after.failed = 0; after.lockUntil = 0; notes.push('PIN reset'); }
    if (b.unlock) { after.failed = 0; after.lockUntil = 0; notes.push('unlocked'); }
    const admins = Object.values(S.users).filter(x => x.role === 'admin' && !x.disabled && x.id !== u.id).length;
    if (u.role === 'admin' && (after.role !== 'admin' || after.disabled) && admins === 0) return send(res, 400, { error: 'There must always be at least one active administrator.' });
    if (u.id === ctx.user.id && (after.disabled || after.role !== 'admin')) return send(res, 400, { error: 'You cannot remove your own administrator access.' });
    commit([userEntry(after, ctx.user.id, notes.join(', '))]);
    if (after.disabled || b.pin !== undefined) { for (const [k, s] of Object.entries(S.sessions)) if (s.userId === u.id) delete S.sessions[k]; saveSnap(); }
    return send(res, 200, { user: publicUser(after) });
  }
  if (p === '/api/devices' && req.method === 'GET') {
    if (!admin) return send(res, 403, { error: 'Administrators only.' });
    return send(res, 200, { devices: Object.values(S.devices).map(d => ({ id: d.id, code: d.code, name: d.name, firstSeen: d.firstSeen, lastSeen: d.lastSeen, revoked: !!d.revoked, lastUser: (S.users[d.lastUser] || {}).name || '' })) });
  }
  const dm = /^\/api\/devices\/([A-Za-z0-9_-]+)$/.exec(p);
  if (dm && req.method === 'POST') {
    if (!admin) return send(res, 403, { error: 'Administrators only.' });
    const d = S.devices[dm[1]]; if (!d) return send(res, 404, { error: 'No such device.' });
    if (d.id === ctx.device.id) return send(res, 400, { error: 'You cannot block the device you are using.' });
    const b = await json(req); commit([{ kind: 'device', id: d.id, after: { ...d, revoked: !!b.revoked }, user: ctx.user.id, note: b.revoked ? 'Device blocked' : 'Device unblocked' }]);
    for (const [k, s] of Object.entries(S.sessions)) if (s.deviceId === d.id) delete S.sessions[k];
    saveSnap(); return send(res, 200, { ok: true });
  }
  if (p === '/api/audit' && req.method === 'GET') {
    if (!admin) return send(res, 403, { error: 'Administrators only.' });
    const from = url.searchParams.get('from') || '', to = url.searchParams.get('to') || '9999', who = url.searchParams.get('user') || '', what = url.searchParams.get('c') || '';
    const names = Object.fromEntries(Object.values(S.users).map(u => [u.id, u.name])), out = [];
    const lines = fs.existsSync(JOURNAL) ? fs.readFileSync(JOURNAL, 'utf8').split('\n') : [];
    for (let i = lines.length - 1; i >= 0 && out.length < 1000; i--) {
      if (!lines[i].trim()) continue; let e; try { e = JSON.parse(lines[i]); } catch (x) { continue; }
      const day = String(e.t || '').slice(0, 10); if (day < from || day > to) continue;
      if (who && e.user !== who) continue; if (what && e.c !== what && e.kind !== what) continue;
      const strip = o => { if (!o) return o; const x = { ...o }; delete x.pin; return x; };
      out.push({ seq: e.seq, t: e.t, kind: e.kind, op: e.op, c: e.c, id: e.id, user: names[e.user] || e.user, note: e.note || e.reason || '', before: e.kind === 'user' ? undefined : strip(e.before), after: e.kind === 'user' ? { name: e.after.name, role: e.after.role, disabled: e.after.disabled } : strip(e.after) });
    }
    return send(res, 200, { entries: out });
  }
  if (p === '/api/backup' && req.method === 'GET') {
    if (!admin) return send(res, 403, { error: 'Administrators only.' });
    const pack = { app: 'junior-steps-server-backup', version: VERSION, at: now(), store: { ...S, sessions: {} }, journal: fs.existsSync(JOURNAL) ? fs.readFileSync(JOURNAL, 'utf8') : '' };
    commit([{ kind: 'note', user: ctx.user.id, note: 'Server backup downloaded' }]);
    res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': 'attachment; filename="junior-steps-server-backup-' + todayCAT() + '.json.gz"', 'Cache-Control': 'no-store' });
    return res.end(zlib.gzipSync(JSON.stringify(pack)));
  }
  if (p === '/api/restore' && req.method === 'POST') {
    if (!admin) return send(res, 403, { error: 'Administrators only.' });
    if (req.headers['x-confirm'] !== 'RESTORE') return send(res, 400, { error: 'Confirmation missing.' });
    let pack; try { const raw = await body(req, 200e6); pack = JSON.parse((raw[0] === 0x1f ? zlib.gunzipSync(raw) : raw).toString('utf8')); } catch (e) { return send(res, 400, { error: 'That file is not a server backup.' }); }
    if (!pack || pack.app !== 'junior-steps-server-backup' || !pack.store || pack.store.v !== 2) return send(res, 400, { error: 'That file is not a server backup.' });
    writeAtomic(path.join(BACKUP_DIR, 'before-restore-' + Date.now() + '.json.gz'), zlib.gzipSync(JSON.stringify({ store: S, journal: fs.existsSync(JOURNAL) ? fs.readFileSync(JOURNAL, 'utf8') : '' })));
    const keep = S.sessions; S = pack.store; S.sessions = keep; S.meta.ops = S.meta.ops || {};
    writeAtomic(JOURNAL, pack.journal || ''); commit([{ kind: 'note', user: ctx.user.id, note: 'Restored from backup made ' + str(pack.at, 30) }]);
    for (const s of Object.values(S.sessions)) if (!S.users[s.userId]) s.expires = 0;
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Not found.' });
}

function serveFile(p, res) {
  const name = path.basename(decodeURIComponent(p)) || 'index.html';
  if (PRIVATE.has(name) || !TYPES[path.extname(name)]) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(ROOT, name), (e, d) => {
    if (e) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)], 'Cache-Control': name === 'sw.js' || name.endsWith('.html') ? 'no-cache' : 'public, max-age=300' }); res.end(d);
  });
}

load();
http.createServer((req, res) => {
  route(req, res).catch(e => { if (!res.headersSent) send(res, e.code || 500, { error: e.code === 413 ? 'Upload too large.' : e.code === 400 ? 'Bad request.' : 'Server error.' }, e.code === 413 ? { Connection: 'close' } : {}); if (!e.code) console.error(e); });
}).listen(PORT, () => console.log('Junior Steps School System ' + VERSION + ' on port ' + PORT + (Object.keys(S.users).length ? '' : ' — not set up yet (needs SETUP_CODE)')));
