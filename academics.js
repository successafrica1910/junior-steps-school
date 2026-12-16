/* Academic portal — primary and secondary run separately; results issued only to paid-up learners */
const Academics = {
  school: 'primary', tab: 'marks', sel: {},
  levels(sch) { return DB.settings.levels.filter(l => l.school === sch); },
  key: (y, t, sch) => `${y}-T${t}-${sch}`,
  isPublished(y, t, sch) { return !!DB.settings.published[this.key(y, t, sch)]; },
  res(sid, y, t) { return DB.where('results', r => r.studentId === sid && r.year == y && r.term == t); },
  classList(level, stream) { return DB.all('students').filter(s => Stu.active(s) && s.level === level && (!stream || s.stream === stream)).sort((a, b) => Stu.name(a).localeCompare(Stu.name(b))); },
  average(sid, y, t) { const r = this.res(sid, y, t).filter(x => x.subject !== '__remarks' && x.mark !== '' && x.mark != null); return r.length ? r.reduce((a, x) => a + +x.mark, 0) / r.length : null; },
  position(s, y, t) {
    const avgs = this.classList(s.level, s.stream).map(x => [x.id, this.average(x.id, y, t)]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);
    const i = avgs.findIndex(x => x[0] === s.id); return i < 0 ? '' : `${i + 1} of ${avgs.length}`;
  },
  canRelease(s, y, t) { return Fin.paidUp(s.id) && this.isPublished(y, t, Stu.school(s)); },
  reportHtml(s, y, t, internal) {
    const sch = Stu.school(s), rows = this.res(s.id, y, t).filter(r => r.subject !== '__remarks');
    const rem = this.res(s.id, y, t).find(r => r.subject === '__remarks') || {};
    const avg = this.average(s.id, y, t), [g, d] = Grade(sch, avg == null ? '' : Math.round(avg));
    const subj = DB.settings.subjects[sch].filter(x => rows.find(r => r.subject === x)).concat(rows.map(r => r.subject).filter(x => !DB.settings.subjects[sch].includes(x)));
    return `<div class="report" style="position:relative">${internal ? '<div style="position:absolute;top:40%;left:0;right:0;text-align:center;font-size:42px;font-weight:800;color:rgba(179,38,30,.18);transform:rotate(-12deg);pointer-events:none">NOT RELEASED</div>' : ''}
      ${UI.schoolHeader()}<h3 style="text-align:center">${sch === 'primary' ? 'PRIMARY' : 'SECONDARY'} SCHOOL REPORT — ${y} TERM ${t}</h3>
      <p><b>${esc(Stu.name(s))}</b> · ${esc(s.admNo)} · ${esc(s.level)} ${esc(s.stream)} · Position: ${esc(this.position(s, y, t))}</p>
      <table><thead><tr><th>Subject</th><th class="n">Mark %</th><th>${sch === 'primary' ? 'Unit' : 'Grade'}</th><th>Comment</th></tr></thead><tbody>
      ${subj.map(x => { const r = rows.find(z => z.subject === x); const [gg] = Grade(sch, r.mark); return `<tr><td>${esc(x)}</td><td class="n">${esc(r.mark)}</td><td>${esc(gg)}</td><td>${esc(r.comment)}</td></tr>`; }).join('') || '<tr><td colspan="4">No marks entered yet.</td></tr>'}
      <tr><th>Average</th><th class="n">${avg == null ? '' : avg.toFixed(1)}</th><th>${esc(g)}</th><th>${esc(d)}</th></tr></tbody></table>
      <p><b>Class teacher:</b> ${esc(rem.teacher || '')}</p><p><b>Head:</b> ${esc(rem.head || '')}</p>
      <p style="margin-top:24px">Signed: ____________________ &nbsp; Next term begins: ${esc(rem.nextTerm || '')}</p></div>`;
  },
  showReport(s, y, t) {
    const ok = this.canRelease(s, y, t), staff = App.user && ['admin', 'teacher'].includes(App.user.role);
    const rem = this.res(s.id, y, t).find(r => r.subject === '__remarks') || {};
    const why = !Fin.paidUp(s.id) ? `Outstanding balance of ${Fmt.money(Fin.balance(s.id))}. Results are issued once fees are paid up.` : `${y} Term ${t} ${Stu.school(s)} results have not been published yet.`;
    UI.modal('Report — ' + Stu.name(s), (ok ? '' : `<div class="lock" style="margin-bottom:12px">Not released: ${esc(why)}</div>`) + this.reportHtml(s, y, t, !ok) +
      (staff ? `<div class="form" style="margin-top:14px"><label class="full">Class teacher's remark<input id="rt" value="${esc(rem.teacher)}"></label><label class="full">Head's remark<input id="rh" value="${esc(rem.head)}"></label><label>Next term begins<input id="rn" value="${esc(rem.nextTerm)}"></label></div>` : ''), {
      actions: [...(staff ? [{ label: 'Save remarks', run: m => { DB.put('results', Object.assign(rem, { studentId: s.id, year: y, term: t, subject: '__remarks', school: Stu.school(s), teacher: $('#rt', m).value, head: $('#rh', m).value, nextTerm: $('#rn', m).value })); UI.toast('Remarks saved'); } }] : []),
      ...(ok ? [{ label: 'Print / issue', run: () => { UI.print(this.reportHtml(s, y, t)); return false; } }] : [])]
    });
  },
  studentResults(root, s) {
    const all = DB.where('results', r => r.studentId === s.id && r.subject !== '__remarks');
    const keys = [...new Set(all.map(r => `${r.year}|${r.term}`))].sort().reverse();
    root.innerHTML = `<div class="card">${keys.length ? `<table><thead><tr><th>Term</th><th class="n">Average</th><th>Status</th><th></th></tr></thead><tbody>${keys.map(k => { const [y, t] = k.split('|'); const a = this.average(s.id, y, t); return `<tr><td>${y} Term ${t}</td><td class="n">${a == null ? '' : a.toFixed(1)}</td><td>${this.canRelease(s, y, t) ? '<span class="pill ok">Released</span>' : '<span class="pill bad">Withheld</span>'}</td><td class="right"><button class="btn sm ghost" data-k="${k}">Open report</button></td></tr>`; }).join('')}</tbody></table>` : '<div class="empty">No results recorded yet.</div>'}</div>`;
    $$('[data-k]', root).forEach(b => b.onclick = () => { const [y, t] = b.dataset.k.split('|'); this.showReport(s, +y, +t); });
  },
  pickers(sch) {
    const S = DB.settings, lv = this.levels(sch), sel = this.sel[sch] = this.sel[sch] || {};
    sel.level = lv.find(l => l.id === sel.level) ? sel.level : lv[0].id;
    const streams = lv.find(l => l.id === sel.level).streams;
    sel.stream = streams.includes(sel.stream) ? sel.stream : '';
    sel.year = sel.year || S.year; sel.term = sel.term || S.term;
    sel.subject = S.subjects[sch].includes(sel.subject) ? sel.subject : S.subjects[sch][0];
    return `<div class="row"><label>Grade / Form<select data-p="level">${UI.opts(lv.map(l => l.id), sel.level)}</select></label>
      <label>Class<select data-p="stream">${UI.opts([['', 'All classes'], ...streams], sel.stream)}</select></label>
      <label class="fit">Year<input data-p="year" type="number" value="${sel.year}" style="width:110px"></label>
      <label class="fit">Term<select data-p="term">${UI.opts([1, 2, 3], sel.term)}</select></label>
      ${this.tab === 'marks' ? `<label>Subject<select data-p="subject">${UI.opts(S.subjects[sch], sel.subject)}</select></label>` : ''}</div>`;
  },
  render(root) {
    const sch = this.school, S = DB.settings;
    root.innerHTML = `<div class="tabs" id="schTabs">${[['primary', 'Primary school (ECD – Grade 7)'], ['secondary', 'Secondary school (Form 1 – Upper 6)']].map(([k, t]) => `<button data-sch="${k}" class="${k === sch ? 'on' : ''}" style="font-size:17px">${t}</button>`).join('')}</div><div id="ab"></div>`;
    $$('[data-sch]', root).forEach(b => b.onclick = () => { this.school = b.dataset.sch; this.render(root); });
    const b = $('#ab', root);
    b.innerHTML = '<div id="ac"></div>';
    UI.tabs(b, [['marks', 'Enter marks'], ['reports', 'Report cards'], ['publish', 'Publish & parent portal']], this.tab, t => { this.tab = t; this.render(root); });
    const c = $('#ac', b);
    if (this.tab !== 'publish') c.innerHTML = `<div class="card">${this.pickers(sch)}</div><div id="aw"></div>`;
    $$('[data-p]', c).forEach(el => el.onchange = () => { this.sel[sch][el.dataset.p] = el.type === 'number' || el.dataset.p === 'term' ? +el.value : el.value; this.render(root); });
    const sel = this.sel[sch] || {}, w = $('#aw', c);
    if (this.tab === 'marks') {
      const list = this.classList(sel.level, sel.stream);
      w.innerHTML = `<div class="card"><h2>${esc(sel.subject)} — ${esc(sel.level)} ${esc(sel.stream)} · ${sel.year} Term ${sel.term}</h2>${list.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Learner</th><th class="n">Mark %</th><th>${sch === 'primary' ? 'Unit' : 'Grade'}</th><th>Comment</th></tr></thead><tbody>
        ${list.map(s => { const r = this.res(s.id, sel.year, sel.term).find(x => x.subject === sel.subject) || {}; return `<tr data-sid="${esc(s.id)}"><td>${esc(Stu.name(s))} <span class="muted">${esc(s.stream)}</span></td><td class="n"><input class="mk" type="number" min="0" max="100" value="${esc(r.mark)}" style="width:90px"></td><td class="gd">${esc(Grade(sch, r.mark)[0])}</td><td><input class="cm" value="${esc(r.comment)}" style="width:100%"></td></tr>`; }).join('')}
        </tbody></table></div><div class="row" style="margin-top:12px"><span class="muted">${this.isPublished(sel.year, sel.term, sch) ? (App.is() ? 'These results are published: any change you save is flagged and recorded.' : 'These results are published and locked. Ask an administrator if a mark is wrong.') : 'Marks save when you press Save. Grades follow the ' + sch + ' grading scale in Settings.'}</span>${!this.isPublished(sel.year, sel.term, sch) || App.is() ? '<button class="btn fit" id="sv">Save marks</button>' : ''}</div>` : '<div class="empty">No active learners in this class.</div>'}</div>`;
      $$('.mk', w).forEach(i => i.oninput = () => { i.closest('tr').querySelector('.gd').textContent = Grade(sch, i.value)[0]; });
      const sv = $('#sv', w); sv && (sv.onclick = () => {
        let n = 0; $$('tr[data-sid]', w).forEach(tr => {
          const sid = tr.dataset.sid, mark = $('.mk', tr).value, comment = $('.cm', tr).value.trim();
          const r = this.res(sid, sel.year, sel.term).find(x => x.subject === sel.subject);
          if (mark === '' && !r) return;
          if (mark !== '' && (+mark < 0 || +mark > 100)) return;
          DB.put('results', Object.assign(r || {}, { studentId: sid, year: sel.year, term: sel.term, subject: sel.subject, school: sch, mark: mark === '' ? '' : +mark, comment, by: App.user.name })); n++;
        }); UI.toast(`Saved ${n} marks`);
      });
    }
    if (this.tab === 'reports') {
      const list = this.classList(sel.level, sel.stream), pub = this.isPublished(sel.year, sel.term, sch);
      w.innerHTML = `<div class="card"><h2>Report cards — ${esc(sel.level)} ${esc(sel.stream)} · ${sel.year} Term ${sel.term}</h2><p class="muted">${pub ? 'Results are published.' : 'Not yet published — reports are visible to staff only.'} Learners with a balance cannot be issued a report.</p>
        ${list.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Learner</th><th class="n">Average</th><th>Position</th><th>Fees</th><th>Report</th></tr></thead><tbody>${list.map(s => { const a = this.average(s.id, sel.year, sel.term); return `<tr class="click" data-r="${esc(s.id)}"><td>${esc(Stu.name(s))}</td><td class="n">${a == null ? '—' : a.toFixed(1)}</td><td>${esc(this.position(s, sel.year, sel.term))}</td><td>${Fin.paidUp(s.id) ? '<span class="pill ok">Paid up</span>' : `<span class="pill bad">${Fmt.money(Fin.balance(s.id))}</span>`}</td><td>${this.canRelease(s, sel.year, sel.term) ? '<span class="pill ok">Can issue</span>' : '<span class="pill bad">Withheld</span>'}</td></tr>`; }).join('')}</tbody></table></div>
        <div class="row" style="margin-top:12px"><span></span><button class="btn fit" id="pa">Print all releasable reports</button></div>` : '<div class="empty">No learners in this class.</div>'}</div>`;
      $$('[data-r]', w).forEach(r => r.onclick = () => this.showReport(DB.get('students', r.dataset.r), sel.year, sel.term));
      const pa = $('#pa', w); pa && (pa.onclick = () => { const ok = list.filter(s => this.canRelease(s, sel.year, sel.term)); if (!ok.length) return UI.toast('No reports can be issued yet'); UI.print(ok.map(s => this.reportHtml(s, sel.year, sel.term)).join('<div style="page-break-after:always"></div>')); });
    }
    if (this.tab === 'publish') {
      const terms = [];
      for (let y = S.year; y >= S.year - 1; y--) for (let t = 3; t >= 1; t--) terms.push([y, t]);
      c.innerHTML = `<div class="g2"><div class="card"><h2>Publish ${sch} results</h2><p class="muted">Publishing makes reports available to paid-up learners in the parent portal and for printing.</p>
        <table><tbody>${terms.map(([y, t]) => { const p = this.isPublished(y, t, sch); return `<tr><td>${y} Term ${t}</td><td>${p ? '<span class="pill ok">Published</span>' : '<span class="pill">Draft</span>'}</td><td class="right">${App.user.role === 'admin' ? `<button class="btn sm ${p ? 'ghost' : ''}" data-pub="${y}|${t}">${p ? 'Unpublish' : 'Publish'}</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>
        <div class="card"><h2>Parent portal — results lookup</h2><p class="muted">Parents enter the admission number and the private parent code (printed on fee receipts and on the learner's profile). Online, parents use parent.html on their phones. Only published results for paid-up learners are shown.</p>
        <form class="form" id="pl"><label>Admission no.<input name="adm" required></label><label>Parent code<input name="code" required autocapitalize="characters"></label>
        <label>Year<input name="y" type="number" value="${S.year}"></label><label>Term<select name="t">${UI.opts([1, 2, 3], S.term)}</select></label><div class="full"><button class="btn">View results</button></div></form><div id="plr" style="margin-top:12px"></div></div></div>`;
      $$('[data-pub]', c).forEach(bt => bt.onclick = () => { const k = this.key(...bt.dataset.pub.split('|'), sch); S.published[k] = !S.published[k]; DB.saveSettings(['published']); this.render(root); });
      $('#pl', c).onsubmit = e => {
        e.preventDefault(); const f = UI.formData(e.target), out = $('#plr', c);
        const s = DB.all('students').find(x => (x.admNo || '').toLowerCase() === f.adm.toLowerCase() && (x.portalCode || '').toUpperCase() === f.code.toUpperCase());
        if (!s) { out.innerHTML = '<div class="lock">No learner found with those details.</div>'; return; }
        if (Stu.school(s) !== sch) { out.innerHTML = `<div class="lock">This learner is in the ${esc(Stu.school(s))} school. Switch tab above.</div>`; return; }
        if (!this.isPublished(f.y, f.t, sch)) { out.innerHTML = '<div class="lock">These results are not published yet.</div>'; return; }
        if (!Fin.paidUp(s.id)) { out.innerHTML = `<div class="lock">Results are withheld: there is an outstanding balance of ${Fmt.money(Fin.balance(s.id))}. Please contact the bursar.</div>`; return; }
        out.innerHTML = this.reportHtml(s, +f.y, +f.t);
      };
    }
  }
};
App.register({
  id: 'academics', title: 'Academic portal', order: 30, roles: ['teacher'],
  icon: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 2 9 2 12 0v-5"/>',
  render: root => Academics.render(root)
});
