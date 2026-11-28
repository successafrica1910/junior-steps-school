/* Junior Steps — simple online sync server (Node.js 18+, no extra packages).
   Run:  SYNC_TOKEN=choose-a-long-secret node server.js
   It also serves the app itself, so staff can open http://<server-address>:8080 and install it,
   and the parent results portal at http://<server-address>:8080/parent.html
   In the app: Settings → Backup & sync → URL  http://<server-address>:8080/api/sync  and the same token.
   For use over the internet, put it behind HTTPS (e.g. a cheap VPS with Caddy, or Render/Railway). */
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 8080, TOKEN = process.env.SYNC_TOKEN || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data'); fs.mkdirSync(DATA_DIR, { recursive: true });
const DATA = path.join(DATA_DIR, 'school-data.json');
const ROOT = __dirname, PRIVATE = new Set(['server.js', 'package.json', 'render.yaml']);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const load = () => { try { return JSON.parse(fs.readFileSync(DATA, 'utf8')); } catch { return null; } };
function merge(cur, inc) {
  if (!cur) return inc;
  for (const [c, list] of Object.entries(inc.data || {})) {
    const map = new Map((cur.data[c] || []).map(r => [r.id, r]));
    for (const r of list) { const o = map.get(r.id); if (!o || (r.updatedAt || 0) > (o.updatedAt || 0)) map.set(r.id, r); }
    cur.data[c] = [...map.values()];
  }
  if ((inc.settings?.updatedAt || 0) > (cur.settings?.updatedAt || 0)) cur.settings = inc.settings;
  cur.exportedAt = new Date().toISOString(); return cur;
}
/* ---------- Parent results portal (parent.html) ----------
   Parents send admission no. + parent code. They only ever receive their own child's
   PUBLISHED results, and only when the account balance is fully paid. Nothing else is exposed. */
const tries = new Map();
function limited(ip) { const now = Date.now(), t = (tries.get(ip) || []).filter(x => now - x < 10 * 60e3); t.push(now); tries.set(ip, t); return t.length > 15; }
function parentReports(db, adm, code) {
  const D = db.data, S = db.settings, live = c => (D[c] || []).filter(r => !r.deleted);
  const st = live('students').find(x => (x.admNo || '').toLowerCase() === adm.toLowerCase() && (x.portalCode || '').toUpperCase() === code.toUpperCase());
  if (!st) return { error: 'No learner found with that admission number and parent code.' };
  const sum = (c, f) => live(c).filter(f).reduce((a, r) => a + (+r[c === 'invoices' ? 'total' : 'amount'] || 0), 0);
  const balance = Math.round((sum('invoices', i => i.studentId === st.id) - sum('payments', p => p.studentId === st.id)) * 100) / 100;
  const lvl = S.levels.find(l => l.id === st.level) || {}, sch = lvl.school || 'primary';
  const head = { school: S.school, learner: `${st.firstName} ${st.surname}`, admNo: st.admNo, level: st.level, stream: st.stream, currency: S.currency };
  if (balance > 0) return { ...head, withheld: true, balance };
  const grade = m => { if (m === '' || m == null) return ['', '']; const g = S.grading[sch].find(([min]) => +m >= min) || []; return [g[1] || '', g[2] || '']; };
  const res = live('results').filter(r => r.studentId === st.id);
  const terms = [...new Set(res.map(r => `${r.year}|${r.term}`))].filter(k => { const [y, t] = k.split('|'); return S.published[`${y}-T${t}-${sch}`]; }).sort().reverse();
  const avgOf = (sid, y, t) => { const r = live('results').filter(x => x.studentId === sid && x.year == y && x.term == t && x.subject !== '__remarks' && x.mark !== '' && x.mark != null); return r.length ? r.reduce((a, x) => a + +x.mark, 0) / r.length : null; };
  const reports = terms.map(k => {
    const [y, t] = k.split('|'), rows = res.filter(r => r.year == y && r.term == t);
    const rem = rows.find(r => r.subject === '__remarks') || {}, avg = avgOf(st.id, y, t);
    const mates = live('students').filter(x => ['New', 'Returning'].includes(x.status) && x.level === st.level && x.stream === st.stream).map(x => [x.id, avgOf(x.id, y, t)]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);
    const pos = mates.findIndex(x => x[0] === st.id);
    return { year: +y, term: +t, school: sch, position: pos < 0 ? '' : `${pos + 1} of ${mates.length}`,
      subjects: rows.filter(r => r.subject !== '__remarks').map(r => ({ subject: r.subject, mark: r.mark, grade: grade(r.mark)[0], comment: r.comment || '' })),
      average: avg == null ? null : Math.round(avg * 10) / 10, overall: grade(avg == null ? '' : Math.round(avg)), teacher: rem.teacher || '', head: rem.head || '', nextTerm: rem.nextTerm || '' };
  });
  return { ...head, reports };
}

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.end();
  if (req.url.startsWith('/api/parent') && req.method === 'POST') {
    res.setHeader('Content-Type', 'application/json');
    if (limited(req.socket.remoteAddress)) { res.statusCode = 429; return res.end(JSON.stringify({ error: 'Too many attempts. Please wait 10 minutes and try again.' })); }
    let body = ''; req.on('data', d => { body += d; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      try { const { adm = '', code = '' } = JSON.parse(body); const db = load();
        if (!db) return res.end(JSON.stringify({ error: 'Results are not available yet.' }));
        if (!adm.trim() || !code.trim()) return res.end(JSON.stringify({ error: 'Enter the admission number and parent code.' }));
        res.end(JSON.stringify(parentReports(db, adm.trim(), code.trim())));
      } catch (e) { res.statusCode = 400; res.end(JSON.stringify({ error: 'Bad request' })); }
    }); return;
  }
  if (req.url.startsWith('/api/sync')) {
    if (TOKEN && req.headers.authorization !== 'Bearer ' + TOKEN) { res.statusCode = 401; return res.end('Wrong token'); }
    if (req.method === 'GET') { res.setHeader('Content-Type', 'application/json'); const d = load(); return res.end(d ? JSON.stringify(d) : ''); }
    let body = ''; req.on('data', d => body += d);
    req.on('end', () => {
      try { const merged = merge(load(), JSON.parse(body)); fs.writeFileSync(DATA + '.tmp', JSON.stringify(merged)); fs.renameSync(DATA + '.tmp', DATA); fs.copyFileSync(DATA, DATA.replace('.json', `-${new Date().toISOString().slice(0, 10)}.json`)); res.end('ok'); }
      catch (e) { res.statusCode = 400; res.end('Bad data: ' + e.message); }
    }); return;
  }
  // all app files sit next to this server file; URLs like modules/x.js or icons/x.svg map to x.js / x.svg
  const name = path.basename(decodeURIComponent(req.url.split('?')[0])) || 'index.html';
  if (PRIVATE.has(name) || !TYPES[path.extname(name)]) { res.statusCode = 404; return res.end('Not found'); }
  fs.readFile(path.join(ROOT, name), (e, d) => { if (e) { res.statusCode = 404; return res.end('Not found'); } res.setHeader('Content-Type', TYPES[path.extname(name)]); res.end(d); });
}).listen(PORT, () => console.log(`Junior Steps sync server on http://localhost:${PORT}  (sync URL: /api/sync)`));
