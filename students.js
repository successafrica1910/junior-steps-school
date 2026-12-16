/* Students & enrolment — ECD to A Level, new and returning learners, parent details */
const Students = {
  filter: { q: '', school: '', level: '', status: 'active' },
  form(s = {}) {
    const S = DB.settings, lv = s.level || S.levels[0].id;
    const streams = (S.levels.find(l => l.id === lv) || {}).streams || [];
    return `<form class="form" id="sf">
      <fieldset><legend>Learner</legend>
        <label>First name(s)<input name="firstName" required value="${esc(s.firstName)}"></label>
        <label>Surname<input name="surname" required value="${esc(s.surname)}"></label>
        <label>Gender<select name="gender">${UI.opts(['Female', 'Male'], s.gender)}</select></label>
        <label>Date of birth<input type="date" name="dob" value="${esc(s.dob)}"></label>
        <label>Birth cert / ID no.<input name="idNo" value="${esc(s.idNo)}"></label>
        <label>Admission no.<input name="admNo" value="${esc(s.admNo)}" placeholder="Created automatically"></label>
      </fieldset>
      <fieldset><legend>Enrolment</legend>
        <label>Date of enrolment<input type="date" name="enrolDate" value="${esc(s.enrolDate || today())}"></label>
        <label>Grade / Form<select name="level" id="lvSel">${UI.opts(S.levels.map(l => [l.id, `${l.id} (${l.stage})`]), lv)}</select></label>
        <label>Class / stream<select name="stream" id="stSel">${UI.opts(streams, s.stream)}</select></label>
        <label>Status<select name="status">${UI.opts(['New', 'Returning', 'Transferred out', 'Withdrawn', 'Completed'], s.status || 'New')}</select></label>
        <label>Boarding<select name="boarding">${UI.opts(['Day', 'Boarder'], s.boarding)}</select></label>
        <label>Previous school<input name="prevSchool" value="${esc(s.prevSchool)}"></label>
      </fieldset>
      <fieldset><legend>Parent / guardian</legend>
        <label>Full name<input name="parentName" required value="${esc(s.parentName)}"></label>
        <label>Relationship<select name="relation">${UI.opts(['Mother', 'Father', 'Guardian', 'Grandparent', 'Sponsor', 'Other'], s.relation)}</select></label>
        <label>Phone<input name="parentPhone" type="tel" required value="${esc(s.parentPhone)}" placeholder="+263 7..."></label>
        <label>Second phone<input name="parentPhone2" type="tel" value="${esc(s.parentPhone2)}"></label>
        <label>Email<input name="parentEmail" type="email" value="${esc(s.parentEmail)}"></label>
        <label>Occupation<input name="parentJob" value="${esc(s.parentJob)}"></label>
        <label class="full">Home address<input name="address" value="${esc(s.address)}"></label>
      </fieldset>
      <label class="full">Medical / other notes<textarea name="notes">${esc(s.notes)}</textarea></label></form>`;
  },
  edit(s) {
    UI.modal(s ? 'Edit learner' : 'Enrol a new learner', this.form(s || {}), {
      onOpen: m => { $('#lvSel', m).onchange = e => { const l = DB.settings.levels.find(x => x.id === e.target.value); $('#stSel', m).innerHTML = UI.opts(l.streams); }; },
      actions: [{
        label: 'Save', run: m => {
          const f = $('#sf', m); if (!f.reportValidity()) return false;
          const rec = Object.assign(s || {}, UI.formData(f));
          if (!rec.admNo) rec.admNo = DB.next('adm', 'JS' + String(DB.settings.year).slice(2) + '-');
          rec.history = rec.history || [{ year: DB.settings.year, level: rec.level, stream: rec.stream, status: rec.status }];
          DB.put('students', rec); UI.toast('Saved ' + Stu.name(rec)); App.refresh();
        }
      }]
    });
  },
  list(root) {
    const F = this.filter, S = DB.settings;
    let rows = DB.all('students').filter(s =>
      (F.status === 'all' || (F.status === 'active' ? Stu.active(s) : s.status === F.status)) &&
      (!F.school || Stu.school(s) === F.school) && (!F.level || s.level === F.level) &&
      (!F.q || `${Stu.name(s)} ${s.admNo} ${s.parentName} ${s.parentPhone}`.toLowerCase().includes(F.q.toLowerCase())));
    const order = Object.fromEntries(S.levels.map((l, i) => [l.id, i]));
    rows.sort((a, b) => (order[a.level] - order[b.level]) || (a.stream || '').localeCompare(b.stream || '') || Stu.name(a).localeCompare(Stu.name(b)));
    root.innerHTML = `<div class="card"><div class="row">
      <label>Search<input id="q" value="${esc(F.q)}" placeholder="Name, admission no, parent or phone"></label>
      <label class="fit">School<select id="fs">${UI.opts([['', 'All'], ['primary', 'Primary (incl. ECD)'], ['secondary', 'Secondary']], F.school)}</select></label>
      <label class="fit">Grade / Form<select id="fl">${UI.opts([['', 'All'], ...S.levels.map(l => l.id)], F.level)}</select></label>
      <label class="fit">Status<select id="fst">${UI.opts([['active', 'Active'], ['all', 'All'], 'New', 'Returning', 'Transferred out', 'Withdrawn', 'Completed'], F.status)}</select></label>
      ${App.is('clerk') ? '<button class="btn" id="add">+ Enrol learner</button>' : ''}</div></div>
      <div class="card"><div class="row" style="margin-bottom:10px"><span class="muted">${rows.length} learners</span>
      ${App.is('clerk') ? '<button class="btn ghost sm fit" id="csv">Import list</button>' : ''}<button class="btn ghost sm fit" id="exp">Copy list</button>${App.is() ? '<button class="btn ghost sm fit" id="promo">Year-end promotion</button>' : ''}</div>
      ${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Adm no.</th><th>Learner</th><th>Class</th><th>Age</th><th>Parent / phone</th><th>Status</th><th class="n">Balance</th></tr></thead><tbody>
      ${rows.map(s => { const b = Fin.balance(s.id); return `<tr class="click" data-id="${esc(s.id)}"><td>${esc(s.admNo)}</td><td><b>${esc(Stu.name(s))}</b></td><td>${esc(s.level)} ${esc(s.stream)}</td><td>${Fmt.age(s.dob)}</td><td>${esc(s.parentName)}<br><span class="muted">${esc(s.parentPhone)}</span></td><td><span class="pill">${esc(s.status)}</span></td><td class="n">${b > 0 ? `<span class="pill bad">${Fmt.money(b)}</span>` : '<span class="pill ok">Paid up</span>'}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<div class="empty">No learners match. Use “Enrol learner” to add one.</div>'}</div>`;
    const re = () => this.list(root);
    $('#q', root).oninput = e => { F.q = e.target.value; clearTimeout(this.t); this.t = setTimeout(() => { re(); const q = $('#q', root); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250); };
    $('#fs', root).onchange = e => { F.school = e.target.value; re(); };
    $('#fl', root).onchange = e => { F.level = e.target.value; re(); };
    $('#fst', root).onchange = e => { F.status = e.target.value; re(); };
    $('#add', root) && ($('#add', root).onclick = () => this.edit());
    $('#csv', root) && ($('#csv', root).onclick = () => this.importCsv());
    $('#exp', root).onclick = () => { const t = ['Adm no,First name,Surname,Gender,DOB,Grade/Form,Class,Status,Parent,Phone,Balance', ...rows.map(s => [s.admNo, s.firstName, s.surname, s.gender, s.dob, s.level, s.stream, s.status, s.parentName, s.parentPhone, Fin.balance(s.id)].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))].join('\n'); navigator.clipboard.writeText(t).then(() => UI.toast('List copied — paste into Excel'), () => UI.download('learners.csv', t, 'text/csv')); };
    $('#promo', root) && ($('#promo', root).onclick = () => this.promote());
    $$('tr[data-id]', root).forEach(r => r.onclick = () => App.go('students', r.dataset.id));
  },
  importCsv() {
    UI.modal('Import learners', `<p class="muted">Paste rows from Excel or a CSV file, one learner per line, columns in this order:<br><b>First name, Surname, Gender, Date of birth (YYYY-MM-DD), Grade/Form, Class, Parent name, Parent phone</b></p><textarea id="csvt" style="width:100%;min-height:200px" placeholder="Tariro,Moyo,Female,2015-03-02,Grade 5,A,Rudo Moyo,+263771234567"></textarea>`, {
      actions: [{
        label: 'Import', run: m => {
          const lines = $('#csvt', m).value.split(/\r?\n/).map(l => l.split(/\t|,/).map(x => x.trim().replace(/^"|"$/g, ''))).filter(l => l.length >= 5 && l[0]);
          let n = 0; for (const [firstName, surname, gender, dob, level, stream, parentName, parentPhone] of lines) {
            if (/first/i.test(firstName)) continue;
            if (!DB.settings.levels.find(l => l.id === level)) continue;
            DB.put('students', { firstName, surname, gender, dob, level, stream, parentName, parentPhone, status: 'Returning', enrolDate: today(), admNo: DB.next('adm', 'JS' + String(DB.settings.year).slice(2) + '-') }); n++;
          }
          UI.toast(`Imported ${n} learners`); App.refresh();
        }
      }]
    });
  },
  async promote() {
    const S = DB.settings, ids = S.levels.map(l => l.id);
    if (!await UI.confirm('Year-end promotion', `Move every active learner up one grade/form for ${S.year + 1}? ECD A → ECD B → Grade 1 … Grade 7 → Form 1 … Form 4 → Lower 6. Upper 6 learners are marked Completed. Back up first (Settings).`, 'Promote all')) return;
    let n = 0;
    for (const s of DB.all('students').filter(Stu.active)) {
      const i = ids.indexOf(s.level);
      if (i === ids.length - 1) s.status = 'Completed';
      else { s.level = ids[i + 1]; s.status = 'Returning'; if (!S.levels[i + 1].streams.includes(s.stream)) s.stream = S.levels[i + 1].streams[0]; }
      (s.history = s.history || []).push({ year: S.year + 1, level: s.level, stream: s.stream, status: s.status });
      DB.put('students', s); n++;
    }
    S.year += 1; S.term = 1; DB.saveSettings(['year', 'term']); UI.toast(`${n} learners promoted to ${S.year}`); App.refresh();
  },
  profile(root, s, tab = 'details') {
    const tabs = [['details', 'Details'], ['fees', 'Fees & payments'], ['results', 'Results'], ...App.hooks.studentTabs.filter(m => App.can(m)).map(m => [m.id, m.studentTab.title])];
    root.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="btn ghost fit" id="back">← All learners</button><span></span>${App.is('clerk') ? '<button class="btn ghost fit" id="ed">Edit</button><button class="btn ghost fit" id="rc">New parent code</button>' : ''}${App.is() ? '<button class="btn ghost fit" id="dl" style="color:var(--bad);border-color:var(--bad)">Delete</button>' : ''}</div>
      <div class="card"><h2 style="font-size:24px;margin:0">${esc(Stu.name(s))}</h2><p class="muted" style="margin:4px 0 0">${esc(s.admNo)} · ${esc(s.level)} ${esc(s.stream)} · ${esc(s.status)} · ${Fin.paidUp(s.id) ? '<span class="pill ok">Paid up</span>' : `<span class="pill bad">Owes ${Fmt.money(Fin.balance(s.id))}</span>`}</p></div><div id="pt"></div>`;
    const pt = $('#pt', root);
    const show = t => {
      pt.innerHTML = '';
      const body = document.createElement('div'); pt.appendChild(body);
      UI.tabs(pt, tabs, t, show);
      if (t === 'details') body.innerHTML = `<div class="card"><table><tbody>${[['Gender', s.gender], ['Date of birth', `${Fmt.date(s.dob)} (age ${Fmt.age(s.dob)})`], ['Birth cert / ID', s.idNo], ['Enrolled', Fmt.date(s.enrolDate)], ['School', Stu.school(s) === 'primary' ? 'Primary (incl. ECD)' : 'Secondary'], ['Boarding', s.boarding], ['Previous school', s.prevSchool], ['Parent / guardian', `${s.parentName || ''} (${s.relation || ''})`], ['Phone', [s.parentPhone, s.parentPhone2].filter(Boolean).join(' / ')], ['Email', s.parentEmail], ['Occupation', s.parentJob], ['Address', s.address], ['Notes', s.notes], ['Parent results code', s.portalCode]].map(([k, v]) => `<tr><th style="width:34%">${k}</th><td>${esc(v)}</td></tr>`).join('')}</tbody></table>
        <h2 style="margin-top:18px">Enrolment history</h2><table><thead><tr><th>Year</th><th>Grade / Form</th><th>Status</th></tr></thead><tbody>${(s.history || []).map(h => `<tr><td>${h.year}</td><td>${esc(h.level)} ${esc(h.stream)}</td><td>${esc(h.status)}</td></tr>`).join('')}</tbody></table></div>`;
      else if (t === 'fees') Finance.statement(body, s);
      else if (t === 'results') Academics.studentResults(body, s);
      else { const m = App.modules.find(x => x.id === t); m && m.studentTab.render(body, s); }
    };
    show(tab);
    $('#back', root).onclick = () => App.go('students');
    if (!$('#ed', root)) { $('#dl', root) && ($('#dl', root).onclick = async () => { if (await UI.confirm('Delete learner', `Delete ${Stu.name(s)}? Their invoices and payments stay in the books.`, 'Delete')) { DB.del('students', s.id); App.go('students'); } }); return; }
    $('#ed', root).onclick = () => this.edit(s);
    $('#rc', root).onclick = async () => { if (await UI.confirm('New parent results code', 'Give this learner a new code? The old code will stop working (after the next sync for the online portal).', 'Create new code', false)) { s.portalCode = Portal.newCode(); DB.put('students', s); App.refresh(); } };
    $('#dl', root) && ($('#dl', root).onclick = async () => { if (await UI.confirm('Delete learner', `Delete ${Stu.name(s)}? Their invoices and payments stay in the books. Usually it is better to set the status to Withdrawn or Transferred out.`, 'Delete')) { DB.del('students', s.id); App.go('students'); } });
  }
};
App.register({
  id: 'students', title: 'Learners', order: 10, roles: ['clerk', 'bursar', 'teacher'],
  icon: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  render(root, sub) { const s = sub && DB.get('students', sub); s ? Students.profile(root, s) : Students.list(root); }
});
