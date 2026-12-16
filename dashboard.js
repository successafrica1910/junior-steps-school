/* Dashboard — headline enrolment and money figures */
App.register({
  id: 'dashboard', title: 'Dashboard', order: 1,
  icon: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  render(root) {
    const S = DB.settings, act = DB.all('students').filter(Stu.active);
    const by = sch => act.filter(s => Stu.school(s) === sch).length;
    const ecd = act.filter(s => (Stu.level(s) || {}).stage === 'ECD').length;
    const newThis = act.filter(s => s.status === 'New' && (s.enrolDate || '').startsWith(String(S.year))).length;
    const termInv = DB.where('invoices', i => i.year == S.year && i.term == S.term && i.status === 'active');
    const billed = termInv.reduce((a, i) => a + num(i.total), 0);
    const termPay = DB.where('payments', p => p.year == S.year && p.term == S.term && p.status === 'active');
    const coll = termPay.reduce((a, p) => a + num(p.amount), 0);
    const owing = act.map(s => [s, Fin.balance(s.id)]).filter(([, b]) => b > 0).sort((a, b) => b[1] - a[1]);
    const outstanding = owing.reduce((a, [, b]) => a + b, 0);
    const pct = billed ? Math.round(coll / billed * 100) : 0;
    const levels = S.levels.map(l => [l.id, act.filter(s => s.level === l.id).length]);
    const max = Math.max(1, ...levels.map(l => l[1]));
    const recent = DB.where('payments', p => p.status === 'active').sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
    const waiting = DB.where('approvals', a => a.status === 'pending').length, flagged = [...DB.all('payments'), ...DB.all('invoices'), ...DB.all('results')].filter(r => r.flags && !r.reviewed).length;
    const attention = App.is() && (waiting || flagged) ? `<div class="card" style="border-color:var(--bad)"><h2>Needs your attention</h2><p>${waiting ? `<b>${waiting}</b> request(s) waiting for approval. ` : ''}${flagged ? `<b>${flagged}</b> record(s) flagged for checking. ` : ''}<a href="#audit">Open Checks & approvals</a></p></div>` : '';
    root.innerHTML = attention + `
      <div class="grid">
        <div class="stat hero"><div class="k">Learners enrolled</div><div class="v">${act.length}</div><div class="s">${newThis} new this year · ${act.length - newThis} returning</div></div>
        <div class="stat"><div class="k">ECD · Primary · Secondary</div><div class="v">${ecd} · ${by('primary') - ecd} · ${by('secondary')}</div><div class="s">Active learners by school</div></div>
        <div class="stat"><div class="k">Collected this term</div><div class="v">${Fmt.money(coll)}</div><div class="s">${pct}% of ${Fmt.money(billed)} billed</div></div>
        <div class="stat"><div class="k">Outstanding balances</div><div class="v" style="color:var(--bad)">${Fmt.money(outstanding)}</div><div class="s">${owing.length} learners owing · ${act.length - owing.length} paid up</div></div>
      </div>
      <div class="g2" style="margin-top:16px">
        <div class="card"><h2>Learners by grade and form</h2><div class="bars">${levels.map(([l, n]) => `<div class="b"><span>${esc(l)}</span><div class="t"><div class="f" style="width:${n / max * 100}%"></div></div><span class="right">${n}</span></div>`).join('')}</div></div>
        <div>
          <div class="card"><h2>Highest balances</h2>${owing.length ? `<table class="stack"><thead><tr><th>Learner</th><th>Class</th><th class="n">Balance</th></tr></thead><tbody>${owing.slice(0, 6).map(([s, b]) => `<tr class="click" data-s="${esc(s.id)}"><td>${esc(Stu.name(s))}</td><td>${esc(s.level)} ${esc(s.stream)}</td><td class="n">${Fmt.money(b)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Everyone is paid up.</div>'}</div>
          <div class="card"><h2>Latest payments</h2>${recent.length ? `<table class="stack"><thead><tr><th>Receipt</th><th>Learner</th><th class="n">Amount</th></tr></thead><tbody>${recent.map(p => `<tr><td>${esc(p.receiptNo)}</td><td>${esc(Stu.name(DB.get('students', p.studentId)))}</td><td class="n">${Fmt.money(p.amount)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No payments recorded yet.</div>'}</div>
        </div>
      </div><div id="ext"></div>`;
    $$('[data-s]', root).forEach(r => r.onclick = () => App.go('students', r.dataset.s));
    App.hooks.dashboard.filter(m => App.can(m)).forEach(m => { const d = document.createElement('div'); $('#ext', root).appendChild(d); m.dashboard(d); });
  }
});
