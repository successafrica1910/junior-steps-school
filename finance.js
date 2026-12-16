/* Finance — fee structure, term invoicing, payments, receipts, balances and statements */
const Finance = {
  tab: 'balances',
  pickStudent(id) {
    return `<label class="full">Learner<input list="stuList" id="stuPick" required placeholder="Type a name or admission no." value="${id ? esc(Stu.label(DB.get('students', id))) : ''}"></label>
      <datalist id="stuList">${DB.all('students').filter(Stu.active).map(s => `<option value="${esc(Stu.label(s))}">`).join('')}</datalist>`;
  },
  resolve(m) { const v = $('#stuPick', m).value; return DB.all('students').find(s => Stu.label(s) === v || s.admNo === v.trim()); },
  pay(studentId) {
    UI.modal('Record a payment', `<form class="form" id="pf">${this.pickStudent(studentId)}
      <p class="full muted" id="balNote"></p>
      <label>Amount (${esc(DB.settings.currency)})<input name="amount" type="number" step="0.01" min="0.01" required></label>
      <label>Date<input name="date" type="date" value="${today()}" required></label>
      <label>Method<select name="method">${UI.opts(['Cash', 'EcoCash', 'Bank transfer', 'Swipe / card', 'InnBucks', 'Cheque', 'Other'])}</select></label>
      <label>Reference<input name="ref" placeholder="Bank / mobile money ref"></label>
      <label>Paid by<input name="payer" placeholder="Name of person paying"></label>
      <label class="full">Note<input name="note"></label></form>`, {
      onOpen: m => { const upd = () => { const s = this.resolve(m); $('#balNote', m).textContent = s ? `Current balance: ${Fmt.money(Fin.balance(s.id))}` : ''; }; $('#stuPick', m).oninput = upd; upd(); },
      actions: [{
        label: 'Save & show receipt', run: m => {
          const f = $('#pf', m), s = this.resolve(m); if (!s) { UI.toast('Choose a learner from the list'); return false; } if (!f.reportValidity()) return false;
          const d = UI.formData(f);
          const p = DB.put('payments', { ...d, amount: num(d.amount), studentId: s.id, year: DB.settings.year, term: DB.settings.term, receiptNo: DB.next('rcpt', 'RC'), by: App.user.name });
          App.refresh(); setTimeout(() => this.receipt(p), 50);
        }
      }]
    });
  },
  receiptHtml(p) {
    const s = DB.get('students', p.studentId) || {};
    return `<div class="report">${UI.schoolHeader()}<h3 style="text-align:center">OFFICIAL RECEIPT</h3>
      <table><tbody><tr><th>Receipt no.</th><td>${esc(p.receiptNo)}</td><th>Date</th><td>${Fmt.date(p.date)}</td></tr>
      <tr><th>Learner</th><td>${esc(Stu.name(s))}</td><th>Adm no.</th><td>${esc(s.admNo)}</td></tr>
      <tr><th>Class</th><td>${esc(s.level)} ${esc(s.stream)}</td><th>Term</th><td>${p.year} Term ${p.term}</td></tr>
      <tr><th>Paid by</th><td>${esc(p.payer || s.parentName)}</td><th>Method</th><td>${esc(p.method)} ${esc(p.ref)}</td></tr>
      <tr><th>Amount paid</th><td colspan="3"><b style="font-size:20px">${Fmt.money(p.amount)}</b></td></tr>
      <tr><th>Balance after payment</th><td colspan="3">${Fmt.money(Fin.balance(s.id))} <small>(as at printing)</small></td></tr>
      <tr><th>Received by</th><td colspan="3">${esc(p.by)}</td></tr>
      ${p.status !== 'active' ? `<tr><th>Status</th><td colspan="3"><b>${esc(p.status.toUpperCase())}</b></td></tr>` : ''}
      <tr><th>Results portal</th><td colspan="3">Admission no. <b>${esc(s.admNo)}</b> · Parent code <b>${esc(s.portalCode)}</b> — keep private. Results show once the account is paid up.</td></tr></tbody></table>
      <p style="margin-top:14px;font-size:13px">Parents: check that this receipt is genuine at ${esc(location.origin)}/parent.html (receipt number + amount).</p>
      <p style="margin-top:24px">Signature: ____________________ &nbsp; Stamp:</p></div>`;
  },
  async requestReversal(what, rec) {
    const reason = await UI.ask('Request a reversal', `The ${what} stays in the books until a different administrator approves the reversal. Explain what went wrong.`, 'Send request');
    if (!reason) return;
    DB.op('request', { what, targetId: rec.id, reason }); UI.toast('Reversal request sent for approval');
  },
  receipt(p) {
    const acts = [{ label: 'Print', run: () => { UI.print(this.receiptHtml(p)); return false; } }];
    if (p.status === 'active' && App.is('bursar')) acts.unshift({ label: 'Request reversal', ghost: true, run: () => { this.requestReversal('payment', p); } });
    UI.modal('Receipt ' + p.receiptNo, (p.flags ? `<div class="lock" style="margin-bottom:10px">Flagged for checking: ${esc(p.flags.join('; '))}</div>` : '') + this.receiptHtml(p), { actions: acts });
  },
  invoiceModal(i) {
    const acts = [{ label: 'Print', run: () => { UI.print(this.invoiceHtml(i)); return false; } }];
    if (i.status === 'active' && App.is('bursar')) acts.unshift({ label: 'Request reversal', ghost: true, run: () => { this.requestReversal('invoice', i); } });
    UI.modal('Invoice ' + i.invNo, this.invoiceHtml(i), { actions: acts });
  },
  invoiceHtml(i) {
    const s = DB.get('students', i.studentId) || {};
    return `<div class="report">${UI.schoolHeader()}<h3 style="text-align:center">${i.kind === 'adjustment' ? 'CREDIT / DISCOUNT' : 'INVOICE'} ${esc(i.invNo)} ${i.status !== 'active' ? '(' + esc(i.status.toUpperCase()) + ')' : ''}</h3>${i.note ? `<p>Reason: ${esc(i.note)}</p>` : ''}
      <p>${esc(Stu.name(s))} · ${esc(s.admNo)} · ${esc(s.level)} ${esc(s.stream)}<br>${i.year} Term ${i.term} · Issued ${Fmt.date(i.date)}</p>
      <table><thead><tr><th>Item</th><th class="n">Amount</th></tr></thead><tbody>${i.items.map(x => `<tr><td>${esc(x.item)}</td><td class="n">${Fmt.money(x.amount)}</td></tr>`).join('')}
      <tr><th>Total this invoice</th><th class="n">${Fmt.money(i.total)}</th></tr><tr><td>Total account balance</td><td class="n">${Fmt.money(Fin.balance(s.id))}</td></tr></tbody></table></div>`;
  },
  statement(root, s) {
    const st = r => r.status === 'active' ? '' : r.status === 'pending' ? ' (waiting for approval — not counted)' : ' (' + r.status + ' — not counted)';
    const items = [...DB.where('invoices', i => i.studentId === s.id).map(i => ({ d: i.date, t: i.createdAt, desc: `${i.kind === 'adjustment' ? 'Credit' : 'Invoice'} ${i.invNo} — ${i.year} T${i.term}${st(i)}`, dr: i.status === 'active' ? num(i.total) : 0, show: num(i.total), o: i, k: 'inv' })),
    ...DB.where('payments', p => p.studentId === s.id).map(p => ({ d: p.date, t: p.createdAt, desc: `Receipt ${p.receiptNo} — ${p.method}${st(p)}`, cr: p.status === 'active' ? num(p.amount) : 0, show: num(p.amount), o: p, k: 'pay' }))]
      .sort((a, b) => (a.d || '').localeCompare(b.d || '') || a.t - b.t);
    let bal = 0;
    const html = `<table><thead><tr><th>Date</th><th>Details</th><th class="n">Charged</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>
      ${items.map(x => { bal += (x.dr || 0) - (x.cr || 0); return `<tr class="click" data-k="${x.k}" data-id="${esc(x.o.id)}"><td>${Fmt.date(x.d)}</td><td>${esc(x.desc)}</td><td class="n">${x.k === 'inv' ? Fmt.money(x.show) : ''}</td><td class="n">${x.k === 'pay' ? Fmt.money(x.show) : ''}</td><td class="n">${Fmt.money(bal)}</td></tr>`; }).join('')}
      <tr><th colspan="4">Balance due</th><th class="n">${Fmt.money(bal)}</th></tr></tbody></table>`;
    root.innerHTML = `<div class="card"><div class="row" style="margin-bottom:10px"><h2 style="margin:0">Statement of account</h2>
      ${App.is('bursar') ? '<button class="btn fit" id="np">Record payment</button><button class="btn ghost fit" id="ni">Add charge</button>' : ''}<button class="btn ghost fit" id="ps">Print</button></div>
      ${items.length ? `<div class="scroll">${html}</div>` : '<div class="empty">No invoices or payments yet.</div>'}</div>`;
    const np = $('#np', root); np && (np.onclick = () => this.pay(s.id));
    const ni = $('#ni', root); ni && (ni.onclick = () => this.charge(s.id));
    $('#ps', root).onclick = () => UI.print(`<div class="report">${UI.schoolHeader()}<h3>Statement — ${esc(Stu.name(s))} (${esc(s.admNo)})</h3>${html}</div>`);
    $$('tr[data-k]', root).forEach(r => r.onclick = () => r.dataset.k === 'pay' ? this.receipt(DB.get('payments', r.dataset.id)) : this.invoiceModal(DB.get('invoices', r.dataset.id)));
  },
  charge(studentId) {
    UI.modal('Add a charge / invoice', `<form class="form" id="cf">${this.pickStudent(studentId)}
      <label>Item<input name="item" required placeholder="e.g. Uniform, Trip, Exam fee"></label>
      <label>Amount<input name="amount" type="number" step="0.01" required></label>
      <label>Date<input type="date" name="date" value="${today()}"></label>
      <label class="full">Reason / note<input name="note" maxlength="300" placeholder="Required for a discount or bursary"></label>
      <p class="full muted">A negative amount is a discount or bursary credit. It does not count until a different administrator (the head) approves it.</p></form>`, {
      actions: [{
        label: 'Save', run: m => {
          const f = $('#cf', m), s = this.resolve(m); if (!s) { UI.toast('Choose a learner from the list'); return false; } if (!f.reportValidity()) return false;
          const d = UI.formData(f);
          if (num(d.amount) <= 0 && d.note.length < 5) { UI.toast('A discount or credit needs a reason'); return false; }
          const inv = DB.put('invoices', { invNo: DB.next('inv', 'INV'), studentId: s.id, year: DB.settings.year, term: DB.settings.term, date: d.date, items: [{ item: d.item, amount: num(d.amount) }], kind: 'manual', note: d.note });
          UI.toast(inv.status === 'pending' ? 'Discount saved — waiting for the head\'s approval' : 'Charge added'); App.refresh();
        }
      }]
    });
  },
  async billTerm() {
    const S = DB.settings, act = DB.all('students').filter(Stu.active);
    const already = new Set(DB.where('invoices', i => i.kind === 'term' && i.year == S.year && i.term == S.term && ['active', 'pending'].includes(i.status)).map(i => i.studentId));
    const todo = act.filter(s => !already.has(s.id) && Fin.feesFor(s.level).length);
    const noFee = [...new Set(act.filter(s => !Fin.feesFor(s.level).length).map(s => s.level))];
    if (!todo.length) { UI.toast(noFee.length ? 'Set fees for: ' + noFee.join(', ') : 'Everyone is already billed for this term'); return; }
    const total = todo.reduce((a, s) => a + Fin.feesFor(s.level).reduce((x, f) => x + num(f.amount), 0), 0);
    if (!await UI.confirm('Bill the term', `Create ${S.year} Term ${S.term} invoices for ${todo.length} learners, totalling ${Fmt.money(total)}?${noFee.length ? ' No fees are set for: ' + noFee.join(', ') + '.' : ''}`, 'Create invoices', false)) return;
    for (const s of todo) { const items = Fin.feesFor(s.level).map(f => ({ item: f.item, amount: num(f.amount) })); DB.put('invoices', { invNo: DB.next('inv', 'INV'), studentId: s.id, year: S.year, term: S.term, date: today(), items, kind: 'term' }); }
    UI.toast(`${todo.length} invoices created`); App.refresh();
  },
  feeEditor(root) {
    const S = DB.settings;
    root.innerHTML = `<div class="card"><h2>Fee structure (billed each term)</h2><p class="muted">Add items per grade/form, e.g. Tuition, Levy, Sports, Boarding. “Copy to all in stage” saves typing.</p>
      ${S.levels.map(l => `<details ${l === S.levels[0] ? 'open' : ''} style="border-top:1px solid var(--line);padding:10px 0"><summary><b>${esc(l.id)}</b> <span class="muted">${esc(l.stage)} · ${Fmt.money(Fin.feesFor(l.id).reduce((a, f) => a + num(f.amount), 0))} per term</span></summary>
        <div data-lv="${esc(l.id)}">${(Fin.feesFor(l.id).length ? Fin.feesFor(l.id) : [{ item: 'Tuition', amount: '' }]).map(f => `<div class="row fr" style="margin-top:8px"><label>Item<input class="fi" value="${esc(f.item)}"></label><label>Amount<input class="fa" type="number" step="0.01" value="${esc(f.amount)}"></label><button class="btn ghost sm fit rm" type="button">Remove</button></div>`).join('')}</div>
        <div class="row" style="margin-top:8px"><button class="btn ghost sm fit addi" data-lv="${esc(l.id)}">+ Item</button><button class="btn ghost sm fit cpy" data-lv="${esc(l.id)}">Copy to all ${esc(l.stage)}</button></div></details>`).join('')}
      ${App.is() ? '<div class="row" style="margin-top:14px"><button class="btn fit" id="savef">Save fee structure</button></div>' : '<p class="muted">Only an administrator can change the fee structure.</p>'}</div>`;
    const collect = () => { $$('[data-lv]', root).filter(d => d.tagName === 'DIV').forEach(d => { S.fees[d.dataset.lv] = $$('.fr', d).map(r => ({ item: $('.fi', r).value.trim(), amount: num($('.fa', r).value) })).filter(x => x.item); }); };
    root.onclick = e => {
      const t = e.target;
      if (t.classList.contains('rm')) t.closest('.fr').remove();
      if (t.classList.contains('addi')) $(`div[data-lv="${CSS.escape(t.dataset.lv)}"]`, root).insertAdjacentHTML('beforeend', `<div class="row fr" style="margin-top:8px"><label>Item<input class="fi"></label><label>Amount<input class="fa" type="number" step="0.01"></label><button class="btn ghost sm fit rm" type="button">Remove</button></div>`);
      if (!App.is()) return;
      if (t.classList.contains('cpy')) { collect(); const l = S.levels.find(x => x.id === t.dataset.lv); S.levels.filter(x => x.stage === l.stage).forEach(x => S.fees[x.id] = JSON.parse(JSON.stringify(S.fees[l.id]))); DB.saveSettings(['fees']); this.feeEditor(root); UI.toast('Copied to all ' + l.stage); }
      if (t.id === 'savef') { collect(); DB.saveSettings(['fees']); UI.toast('Fee structure saved'); this.feeEditor(root); }
    };
  },
  render(root) {
    const S = DB.settings, show = t => { this.tab = t; this.render(root); };
    root.innerHTML = '<div id="fb"></div>'; const b = $('#fb', root);
    UI.tabs(root, [['balances', 'Balances'], ['payments', 'Payments & receipts'], ['invoices', 'Invoices'], ['fees', 'Fee structure']], this.tab, show);
    if (this.tab === 'fees') return this.feeEditor(b);
    const head = `<div class="card"><div class="row">${App.is('bursar') ? `<button class="btn fit" id="np">Record payment</button><button class="btn ghost fit" id="bt">Bill ${S.year} Term ${S.term}</button><button class="btn ghost fit" id="ch">Add charge or discount</button>` : ''}<span></span><label class="fit">Search<input id="fq" value="${esc(this.q || '')}" placeholder="Name or number"></label></div></div>`;
    const q = (this.q || '').toLowerCase(), match = s => !q || `${Stu.name(s)} ${s.admNo}`.toLowerCase().includes(q);
    if (this.tab === 'balances') {
      const rows = DB.all('students').filter(s => match(s) && (Stu.active(s) || Fin.balance(s.id) !== 0)).map(s => [s, Fin.billed(s.id), Fin.paid(s.id)]).sort((a, b) => (b[1] - b[2]) - (a[1] - a[2]));
      const tot = rows.reduce((a, [, x, y]) => [a[0] + x, a[1] + y], [0, 0]);
      b.innerHTML = head + `<div class="card"><div class="grid" style="margin-bottom:14px"><div class="stat"><div class="k">Total billed</div><div class="v">${Fmt.money(tot[0])}</div></div><div class="stat"><div class="k">Total paid</div><div class="v">${Fmt.money(tot[1])}</div></div><div class="stat"><div class="k">Balance due</div><div class="v" style="color:var(--bad)">${Fmt.money(tot[0] - tot[1])}</div></div></div>
        ${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Learner</th><th>Class</th><th>Phone</th><th class="n">Billed</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>${rows.map(([s, x, y]) => `<tr class="click" data-s="${esc(s.id)}"><td><b>${esc(Stu.name(s))}</b><br><span class="muted">${esc(s.admNo)}</span></td><td>${esc(s.level)} ${esc(s.stream)}</td><td>${esc(s.parentPhone)}</td><td class="n">${Fmt.money(x)}</td><td class="n">${Fmt.money(y)}</td><td class="n">${x - y > 0 ? `<b style="color:var(--bad)">${Fmt.money(x - y)}</b>` : `<span class="pill ok">${x - y < 0 ? 'Credit ' + Fmt.money(y - x) : 'Paid up'}</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No learners yet.</div>'}</div>`;
    }
    if (this.tab === 'payments') {
      const rows = DB.all('payments').filter(p => match(DB.get('students', p.studentId) || {}) || (p.receiptNo || '').toLowerCase().includes(q)).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
      b.innerHTML = head + `<div class="card">${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Receipt</th><th>Date</th><th>Learner</th><th>Method</th><th class="n">Amount</th></tr></thead><tbody>${rows.map(p => `<tr class="click" data-p="${esc(p.id)}"><td>${esc(p.receiptNo)}</td><td>${Fmt.date(p.date)}</td><td>${esc(Stu.name(DB.get('students', p.studentId)))}</td><td>${esc(p.method)} ${esc(p.ref)} ${Fin.statusPill(p)} ${Fin.flagPill(p)}</td><td class="n">${Fmt.money(p.amount)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No payments yet.</div>'}</div>`;
    }
    if (this.tab === 'invoices') {
      const rows = DB.all('invoices').filter(i => match(DB.get('students', i.studentId) || {}) || (i.invNo || '').toLowerCase().includes(q)).sort((a, b) => b.createdAt - a.createdAt);
      b.innerHTML = head + `<div class="card">${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Invoice</th><th>Term</th><th>Learner</th><th>Items</th><th class="n">Total</th></tr></thead><tbody>${rows.map(i => `<tr class="click" data-i="${esc(i.id)}"><td>${esc(i.invNo)}</td><td>${i.year} T${i.term}</td><td>${esc(Stu.name(DB.get('students', i.studentId)))}</td><td>${esc(i.items.map(x => x.item).join(', '))} ${Fin.statusPill(i)} ${Fin.flagPill(i)}</td><td class="n">${Fmt.money(i.total)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No invoices yet. Set the fee structure, then use “Bill term”.</div>'}</div>`;
    }
    if ($('#np', b)) { $('#np', b).onclick = () => this.pay(); $('#bt', b).onclick = () => this.billTerm(); $('#ch', b).onclick = () => this.charge(); }
    $('#fq', b).oninput = e => { this.q = e.target.value; clearTimeout(this.t); this.t = setTimeout(() => { this.render(root); const i = $('#fq', root); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); };
    $$('[data-s]', b).forEach(r => r.onclick = () => { location.hash = 'students-' + r.dataset.s; setTimeout(() => { const t = $('[data-tab=fees]'); t && t.click(); }, 30); });
    $$('[data-p]', b).forEach(r => r.onclick = () => this.receipt(DB.get('payments', r.dataset.p)));
    $$('[data-i]', b).forEach(r => r.onclick = () => this.invoiceModal(DB.get('invoices', r.dataset.i)));
  }
};
App.register({
  id: 'finance', title: 'Fees & finance', order: 20, roles: ['bursar'],
  icon: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/>',
  render: root => Finance.render(root)
});
