/* EXAMPLE EXTENSION — Daily attendance register.
   Copy this file as a starting point for new functions (library, transport, timetable, tuck shop, payroll...).
   It shows the three ways a module plugs in: its own page, a dashboard card and a tab on each learner's profile.
   Data is stored with DB.put('attendance', record) and works offline + syncs like everything else.
   (For a brand-new collection name, also add it to COLLECTIONS in core.js.) */
const Attendance = {
  sel: { date: today() },
  register(date, level, stream) { return DB.all('attendance').find(a => a.date === date && a.level === level && a.stream === stream); },
  render(root) {
    const S = DB.settings, sel = this.sel; sel.level = sel.level || S.levels[0].id;
    const lv = S.levels.find(l => l.id === sel.level); sel.stream = lv.streams.includes(sel.stream) ? sel.stream : lv.streams[0];
    const list = DB.all('students').filter(s => Stu.active(s) && s.level === sel.level && s.stream === sel.stream).sort((a, b) => Stu.name(a).localeCompare(Stu.name(b)));
    const reg = this.register(sel.date, sel.level, sel.stream) || { marks: {} };
    root.innerHTML = `<div class="card"><div class="row"><label>Date<input type="date" id="ad" value="${sel.date}"></label>
      <label>Grade / Form<select id="al">${UI.opts(S.levels.map(l => l.id), sel.level)}</select></label>
      <label>Class<select id="as">${UI.opts(lv.streams, sel.stream)}</select></label></div></div>
      <div class="card"><h2>Register — ${esc(sel.level)} ${esc(sel.stream)}, ${Fmt.date(sel.date)}</h2>${list.length ? `<table><tbody>${list.map(s => { const v = reg.marks[s.id] || 'P'; return `<tr data-sid="${esc(s.id)}"><td>${esc(Stu.name(s))}</td><td class="right">${[['P', 'Present'], ['L', 'Late'], ['A', 'Absent']].map(([k, t]) => `<label style="display:inline-flex;gap:4px;align-items:center;margin-left:10px;color:var(--ink)"><input type="radio" name="m-${esc(s.id)}" value="${k}" ${v === k ? 'checked' : ''} style="min-height:auto;width:20px;height:20px">${t}</label>`).join('')}</td></tr>`; }).join('')}</tbody></table>
      <div class="row" style="margin-top:12px"><span class="muted">${reg.id ? 'Register already taken — saving updates it.' : 'Everyone starts as present.'}</span><button class="btn fit" id="asv">Save register</button></div>` : '<div class="empty">No learners in this class.</div>'}</div>`;
    $('#ad', root).onchange = e => { sel.date = e.target.value; this.render(root); };
    $('#al', root).onchange = e => { sel.level = e.target.value; this.render(root); };
    $('#as', root).onchange = e => { sel.stream = e.target.value; this.render(root); };
    const sv = $('#asv', root); sv && (sv.onclick = () => {
      const marks = {}; $$('tr[data-sid]', root).forEach(tr => marks[tr.dataset.sid] = $('input:checked', tr).value);
      DB.put('attendance', Object.assign(reg, { date: sel.date, level: sel.level, stream: sel.stream, year: S.year, term: S.term, marks, by: App.user.name }));
      UI.toast('Register saved'); this.render(root);
    });
  }
};
App.register({
  id: 'attendance', title: 'Attendance', order: 35, roles: ['teacher', 'clerk'],
  icon: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/>',
  render: root => Attendance.render(root),
  dashboard(root) {
    const regs = DB.where('attendance', a => a.date === today());
    const all = regs.flatMap(r => Object.values(r.marks)); const p = all.filter(v => v !== 'A').length;
    root.innerHTML = `<div class="card"><h2>Attendance today</h2>${regs.length ? `<p style="font-size:28px;font-weight:800;margin:0">${Math.round(p / all.length * 100)}% present</p><p class="muted">${all.length - p} absent · ${regs.length} class registers taken</p>` : '<p class="muted">No registers taken yet today.</p>'}</div>`;
  },
  studentTab: {
    title: 'Attendance',
    render(root, s) {
      const S = DB.settings, rs = DB.where('attendance', a => a.year == S.year && a.term == S.term && a.marks[s.id]);
      const c = k => rs.filter(r => r.marks[s.id] === k).length;
      root.innerHTML = `<div class="card"><h2>${S.year} Term ${S.term}</h2><div class="grid"><div class="stat"><div class="k">Present</div><div class="v">${c('P')}</div></div><div class="stat"><div class="k">Late</div><div class="v">${c('L')}</div></div><div class="stat"><div class="k">Absent</div><div class="v">${c('A')}</div></div></div></div>`;
    }
  }
});
