/* Checks & approvals — for administrators (the head / deputy)
   Approvals: discounts, bursaries and reversals wait here; they only take effect when a DIFFERENT administrator approves.
   Needs checking: payments and marks the server flagged (backdated, after a closed day, duplicate number, changed after publishing).
   Day close: once the cash is counted and banked, close the day; later payments for that day are flagged.
   Change log: every change and refusal, with who and when (server time). */
const Audit = {
  tab: 'approvals',
  render(root) {
    root.innerHTML = '<div id="ab"></div>'; const b = $('#ab', root);
    UI.tabs(root, [['approvals', 'Approvals'], ['flags', 'Needs checking'], ['close', 'Day close'], ['log', 'Change log']], this.tab, t => { this.tab = t; this.render(root); });
    const stu = id => Stu.name(DB.get('students', id) || (DB.data.students || []).find(s => s.id === id));
    if (this.tab === 'approvals') {
      const list = DB.all('approvals').sort((a, c) => (c.createdAt || '') > (a.createdAt || '') ? 1 : -1), pend = list.filter(a => a.status === 'pending');
      const kind = a => a.kind === 'adjustment' ? 'Discount / credit' : a.kind === 'reverse-payment' ? 'Reverse a payment' : 'Reverse an invoice';
      b.innerHTML = `<div class="card"><h2>Waiting for approval (${pend.length})</h2><p class="muted">Nothing here counts until it is approved. A request can only be approved by a different administrator from the person who made it.</p>
        ${pend.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Request</th><th>Learner</th><th class="n">Amount</th><th>Reason</th><th>Asked by</th><th></th></tr></thead><tbody>${pend.map(a => `<tr><td><b>${esc(kind(a))}</b><br><span class="muted">${esc(a.number || '')}</span></td><td>${esc(stu(a.studentId))}</td><td class="n">${Fmt.money(Math.abs(a.amount))}</td><td>${esc(a.reason)}</td><td>${esc(a.requestedByName || '')}<br><span class="muted">${esc(Fmt.time(a.createdAt))}</span></td>
          <td class="right">${a.requestedBy === App.user.id ? '<span class="muted">Needs another administrator</span>' : `<button class="btn sm" data-ok="${esc(a.id)}">Approve</button> <button class="btn ghost sm" data-no="${esc(a.id)}">Reject</button>`}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Nothing is waiting.</div>'}</div>
        <div class="card"><h2>Decided</h2>${list.filter(a => a.status !== 'pending').slice(0, 100).map(a => `<p>${a.status === 'approved' ? '<span class="pill ok">Approved</span>' : '<span class="pill bad">Rejected</span>'} ${esc(kind(a))} · ${esc(stu(a.studentId))} · ${Fmt.money(Math.abs(a.amount))} · asked by ${esc(a.requestedByName || '')}, decided by ${esc(a.decidedByName || '')} ${esc(Fmt.time(a.decidedAt))}${a.note ? ' — ' + esc(a.note) : ''}</p>`).join('') || '<p class="muted">None yet.</p>'}</div>`;
      const decide = async (id, decision) => { const note = decision === 'reject' ? await UI.ask('Reject request', 'Say why it is rejected.', 'Reject') : ''; if (decision === 'reject' && !note) return; DB.op('decide', { id, decision, note }); const a = DB.get('approvals', id); if (a) a.status = decision === 'approve' ? 'approved' : 'rejected'; UI.toast('Sent — the server will apply it'); this.render(root); };
      $$('[data-ok]', b).forEach(x => x.onclick = async () => { if (await UI.confirm('Approve', 'Approve this request? It will change the learner\'s balance.', 'Approve', false)) decide(x.dataset.ok, 'approve'); });
      $$('[data-no]', b).forEach(x => x.onclick = () => decide(x.dataset.no, 'reject'));
    }
    if (this.tab === 'flags') {
      const rows = ['payments', 'invoices', 'results'].flatMap(c => DB.all(c).filter(r => r.flags && r.flags.length).map(r => ({ c, r }))).sort((a, c) => (c.r.updatedAt || '') > (a.r.updatedAt || '') ? 1 : -1);
      const open = rows.filter(x => !x.r.reviewed);
      const what = ({ c, r }) => c === 'payments' ? `Payment ${esc(r.receiptNo)} · ${Fmt.money(r.amount)} · dated ${esc(r.date)}` : c === 'invoices' ? `Invoice ${esc(r.invNo)} · ${Fmt.money(r.total)}` : `Mark ${esc(r.subject)} = ${esc(r.mark)} (${r.year} T${r.term})`;
      b.innerHTML = `<div class="card"><h2>Needs checking (${open.length})</h2><p class="muted">The server never refuses money, but it flags anything unusual. Look at each one, compare it with the cash book or bank statement, then mark it as checked with a note.</p>
        ${open.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Record</th><th>Learner</th><th>Why flagged</th><th>By</th><th></th></tr></thead><tbody>${open.map(x => `<tr><td>${what(x)}</td><td>${esc(stu(x.r.studentId))}</td><td>${esc(x.r.flags.join('; '))}</td><td>${esc(x.r.by || '')} · device ${esc(x.r.device || '')}</td><td class="right"><button class="btn sm" data-rv="${esc(x.c)}|${esc(x.r.id)}">Mark checked</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Nothing needs checking.</div>'}</div>
        <div class="card"><h2>Already checked</h2>${rows.filter(x => x.r.reviewed).slice(0, 100).map(x => `<p>${what(x)} — ${esc(x.r.flags.join('; '))}. Checked by ${esc(x.r.reviewed.byName)} ${esc(Fmt.time(x.r.reviewed.at))}: ${esc(x.r.reviewed.note)}</p>`).join('') || '<p class="muted">None yet.</p>'}</div>`;
      $$('[data-rv]', b).forEach(x => x.onclick = async () => { const [c, id] = x.dataset.rv.split('|'); const note = await UI.ask('Mark as checked', 'What did you find? (for example "matches bank slip of 3 March")', 'Save'); if (!note) return; DB.op('review', { c, id, note }); const r = DB.get(c, id); if (r) r.reviewed = { byName: App.user.name, at: new Date().toISOString(), note }; this.render(root); });
    }
    if (this.tab === 'close') {
      const d = this.day || today(), pays = DB.where('payments', p => p.date === d && p.status === 'active');
      const by = {}; for (const p of pays) { const k = p.by || '—'; by[k] = by[k] || { n: 0, cash: 0, total: 0 }; by[k].n++; by[k].total += num(p.amount); if (p.method === 'Cash') by[k].cash += num(p.amount); }
      b.innerHTML = `<div class="card"><h2>Day close</h2><p>Days closed up to and including: <b>${esc(DB.meta.closedThrough ? Fmt.date(DB.meta.closedThrough) : 'none yet')}</b></p>
        <p class="muted">Each afternoon: count the cash, compare it with the totals below and the bank slip, then close the day. Payments that arrive later for a closed day are still accepted (so nothing is lost) but they are flagged for you to check.</p>
        <div class="row"><label class="fit">Day<input type="date" id="cd" value="${esc(d)}" max="${today()}"></label></div>
        <div class="scroll" style="margin-top:12px"><table><thead><tr><th>Received by</th><th class="n">Receipts</th><th class="n">Cash</th><th class="n">All methods</th></tr></thead><tbody>${Object.entries(by).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${v.n}</td><td class="n">${Fmt.money(v.cash)}</td><td class="n">${Fmt.money(v.total)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No payments recorded for this day on this device yet.</td></tr>'}
        <tr><th>Total</th><th class="n">${pays.length}</th><th class="n">${Fmt.money(pays.filter(p => p.method === 'Cash').reduce((a, p) => a + num(p.amount), 0))}</th><th class="n">${Fmt.money(pays.reduce((a, p) => a + num(p.amount), 0))}</th></tr></tbody></table></div>
        <label style="margin-top:12px">Note (cash counted, bank slip number…)<input id="cn" maxlength="300"></label>
        <div class="row" style="margin-top:12px"><span class="muted">${DB.pending() ? 'Sync first: this device still has unsent changes.' : ''}</span><button class="btn fit" id="cl" ${d <= (DB.meta.closedThrough || '') ? 'disabled' : ''}>Close ${esc(Fmt.date(d))}</button></div></div>`;
      $('#cd', b).onchange = e => { this.day = e.target.value; this.render(root); };
      $('#cl', b).onclick = async () => { if (!await UI.confirm('Close day', `Close ${Fmt.date(d)} and every day before it? Payments that arrive later for these days will be flagged.`, 'Close day', false)) return; DB.op('dayclose', { date: d, note: $('#cn', b).value }); DB.meta.closedThrough = d; UI.toast('Day closed'); this.render(root); };
    }
    if (this.tab === 'log') {
      if (!navigator.onLine) { b.innerHTML = '<div class="card empty">The change log is kept on the server. Connect to the internet to see it.</div>'; return; }
      const f = this.f = this.f || { from: today(), to: today(), c: '' };
      b.innerHTML = `<div class="card"><div class="row"><label class="fit">From<input type="date" id="lf" value="${esc(f.from)}"></label><label class="fit">To<input type="date" id="lt" value="${esc(f.to)}"></label>
        <label class="fit">Type<select id="lc">${UI.opts([['', 'Everything'], ['payments', 'Payments'], ['invoices', 'Invoices'], ['approvals', 'Approvals'], ['students', 'Learners'], ['results', 'Results'], ['reject', 'Refused changes'], ['user', 'Users & sign-ins'], ['settings', 'Settings'], ['meta', 'Day close']], f.c)}</select></label><button class="btn fit" id="lg">Show</button></div></div><div id="lo" class="card empty">Loading…</div>`;
      const go = async () => {
        Object.assign(f, { from: $('#lf', b).value, to: $('#lt', b).value, c: $('#lc', b).value });
        try {
          const { entries } = await api(`/audit?from=${encodeURIComponent(f.from)}&to=${encodeURIComponent(f.to)}&c=${encodeURIComponent(f.c)}`, {}, App.user.token);
          const desc = e => { const a = e.after || {}; if (e.kind === 'reject') return 'REFUSED ' + (e.op || '') + ' ' + (e.c || '') + ': ' + e.note; if (e.c === 'payments') return `${e.op} payment ${a.receiptNo} ${Fmt.money(a.amount)} (${a.status})`; if (e.c === 'invoices') return `${e.op} invoice ${a.invNo} ${Fmt.money(a.total)} (${a.status})`; if (e.c === 'approvals') return `${e.op} ${a.kind} ${Fmt.money(Math.abs(a.amount || 0))} — ${a.status}`; if (e.c === 'students') return `${e.op} learner ${a.firstName || ''} ${a.surname || ''} ${a.admNo || ''}`; if (e.c === 'results') return `${e.op} ${a.subject} ${a.mark ?? ''}${e.before && e.before.mark !== a.mark ? ' (was ' + e.before.mark + ')' : ''}`; if (e.kind === 'meta') return 'Closed days up to ' + a.closedThrough; if (e.kind === 'settings') return 'Changed settings'; return e.note || e.kind; };
          $('#lo', b).className = 'card'; $('#lo', b).innerHTML = entries.length ? `<div class="scroll"><table class="stack"><thead><tr><th>When (server)</th><th>Who</th><th>What</th></tr></thead><tbody>${entries.map(e => `<tr><td>${esc(Fmt.time(e.t))}</td><td>${esc(e.user)}</td><td>${esc(desc(e))}${e.note && e.kind !== 'reject' && e.kind !== 'note' ? ' — ' + esc(e.note) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No changes in this period.</p>';
        } catch (e) { $('#lo', b).textContent = e.message; }
      };
      $('#lg', b).onclick = go; go();
    }
  }
};
App.register({
  id: 'audit', title: 'Checks & approvals', order: 27, roles: [],
  icon: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  render: root => Audit.render(root)
});
