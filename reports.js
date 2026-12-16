/* Reports — total receipts per day, week or month, with breakdown by payment method and cashier */
const Reports = {
  by: 'day', open: null,
  monthStart() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; },
  /* period key for a YYYY-MM-DD date */
  key(date) {
    if (this.by === 'day') return date;
    if (this.by === 'month') return date.slice(0, 7);
    const d = new Date(date + 'T00:00'), day = (d.getDay() + 6) % 7; d.setDate(d.getDate() - day); // week starts Monday
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },
  label(k) {
    if (this.by === 'day') return new Date(k + 'T00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    if (this.by === 'month') return new Date(k + '-01T00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const a = new Date(k + 'T00:00'), b = new Date(a); b.setDate(b.getDate() + 6);
    return `Week of ${a.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${b.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  },
  render(root) {
    if (!this.from) { this.from = this.monthStart(); this.to = today(); }
    const pays = DB.where('payments', p => p.date >= this.from && p.date <= this.to && p.status === 'active');
    const reversed = DB.where('payments', p => p.date >= this.from && p.date <= this.to && p.status === 'reversed');
    const methods = [...new Set(pays.map(p => p.method || 'Other'))].sort();
    const groups = new Map();
    for (const p of pays) { const k = this.key(p.date); (groups.get(k) || groups.set(k, []).get(k)).push(p); }
    const rows = [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]))
      .map(([k, list]) => ({ k, list, total: num(list.reduce((a, p) => a + num(p.amount), 0)), m: Object.fromEntries(methods.map(m => [m, num(list.filter(p => (p.method || 'Other') === m).reduce((a, p) => a + num(p.amount), 0))])) }));
    const grand = num(pays.reduce((a, p) => a + num(p.amount), 0)), max = Math.max(1, ...rows.map(r => r.total));
    const avg = rows.length ? grand / rows.length : 0, unit = { day: 'day', week: 'week', month: 'month' }[this.by];
    const table = `<table class="stack"><thead><tr><th>${unit[0].toUpperCase() + unit.slice(1)}</th><th class="n">Receipts</th>${methods.map(m => `<th class="n">${esc(m)}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>
      ${rows.map(r => `<tr class="click" data-k="${esc(r.k)}"><td>${esc(this.label(r.k))}</td><td class="n">${r.list.length}</td>${methods.map(m => `<td class="n">${r.m[m] ? Fmt.money(r.m[m]) : '–'}</td>`).join('')}<td class="n"><b>${Fmt.money(r.total)}</b></td></tr>`).join('')}
      <tr><th>Total</th><th class="n">${pays.length}</th>${methods.map(m => `<th class="n">${Fmt.money(rows.reduce((a, r) => a + r.m[m], 0))}</th>`).join('')}<th class="n">${Fmt.money(grand)}</th></tr></tbody></table>`;
    root.innerHTML = `<div class="card"><div class="row">
      <div class="fit"><label>Total receipts per</label><div class="tabs" style="margin:4px 0 0">${['day', 'week', 'month'].map(b => `<button data-by="${b}" class="${b === this.by ? 'on' : ''}">${b[0].toUpperCase() + b.slice(1)}</button>`).join('')}</div></div>
      <label class="fit">From<input type="date" id="rf" value="${this.from}"></label><label class="fit">To<input type="date" id="rt" value="${this.to}"></label>
      <div class="fit row" style="gap:6px">${[['Today', 0], ['This week', 'w'], ['This month', 'm'], ['This year', 'y']].map(([t, v]) => `<button class="btn ghost sm" data-q="${v}">${t}</button>`).join('')}</div></div></div>
      <div class="grid"><div class="stat hero"><div class="k">Total received</div><div class="v">${Fmt.money(grand)}</div><div class="s">${Fmt.date(this.from)} – ${Fmt.date(this.to)}</div></div>
      <div class="stat"><div class="k">Receipts issued</div><div class="v">${pays.length}</div><div class="s">${rows.length} ${unit}${rows.length === 1 ? '' : 's'} with takings</div></div>
      <div class="stat"><div class="k">Average per ${unit}</div><div class="v">${Fmt.money(avg)}</div><div class="s">over ${unit}s with takings</div></div></div>
      <div class="card" style="margin-top:16px"><div class="row" style="margin-bottom:10px"><h2 style="margin:0">Receipts per ${unit}</h2><button class="btn ghost sm fit" id="rc">Copy for Excel</button><button class="btn sm fit" id="rp">Print report</button></div>
      ${rows.length ? `<div class="bars" style="margin-bottom:14px">${rows.slice(0, 31).map(r => `<div class="b" style="grid-template-columns:minmax(90px,170px) minmax(0,1fr) auto"><span>${esc(this.by === 'day' ? Fmt.date(r.k) : this.label(r.k).replace('Week of ', ''))}</span><div class="t"><div class="f" style="width:${r.total / max * 100}%"></div></div><span class="right" style="white-space:nowrap">${Fmt.money(r.total)}</span></div>`).join('')}</div>
      <div class="scroll">${table}</div><p class="muted" style="font-size:13px">Click a row to see its receipts and the takings per cashier.${reversed.length ? ` ${reversed.length} reversed receipt(s) totalling ${Fmt.money(reversed.reduce((a, p) => a + num(p.amount), 0))} are not counted.` : ''}</p>` : '<div class="empty">No receipts in this period.</div>'}</div>`;
    $$('[data-by]', root).forEach(b => b.onclick = () => { this.by = b.dataset.by; this.render(root); });
    $('#rf', root).onchange = e => { this.from = e.target.value || this.from; this.render(root); };
    $('#rt', root).onchange = e => { this.to = e.target.value || this.to; this.render(root); };
    $$('[data-q]', root).forEach(b => b.onclick = () => {
      const q = b.dataset.q, t = today(); this.to = t;
      if (q === '0') { this.from = t; this.by = 'day'; }
      if (q === 'w') { const d = new Date(); d.setDate(d.getDate() - (d.getDay() + 6) % 7); this.from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; if (this.by === 'month') this.by = 'day'; }
      if (q === 'm') this.from = this.monthStart();
      if (q === 'y') { this.from = t.slice(0, 4) + '-01-01'; this.by = 'month'; }
      this.render(root);
    });
    const title = `Receipts per ${unit}: ${Fmt.date(this.from)} – ${Fmt.date(this.to)}`;
    $('#rp', root).onclick = () => UI.print(`<div class="report">${UI.schoolHeader()}<h3>${esc(title)}</h3><p>Printed ${Fmt.time(new Date().toISOString())} by ${esc(App.user.name)}</p>${table}</div>`);
    $('#rc', root).onclick = () => {
      const t = [[unit, 'Receipts', ...methods, 'Total'].join('\t'), ...rows.map(r => [this.label(r.k), r.list.length, ...methods.map(m => r.m[m]), r.total].join('\t')), ['Total', pays.length, ...methods.map(m => num(rows.reduce((a, r) => a + r.m[m], 0))), grand].join('\t')].join('\n');
      navigator.clipboard.writeText(t).then(() => UI.toast('Copied — paste into Excel'), () => UI.download('receipts.tsv', t, 'text/tab-separated-values'));
    };
    $$('tr[data-k]', root).forEach(r => r.onclick = () => this.detail(rows.find(x => x.k === r.dataset.k)));
  },
  detail(r) {
    const list = [...r.list].sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.receiptNo || '').localeCompare(b.receiptNo || ''));
    const cashiers = [...new Set(list.map(p => p.by || '—'))].map(c => [c, list.filter(p => (p.by || '—') === c)]);
    const html = `<h3 style="margin:8px 0">Takings per cashier</h3><table><thead><tr><th>Received by</th><th class="n">Receipts</th><th class="n">Amount</th></tr></thead><tbody>${cashiers.map(([c, l]) => `<tr><td>${esc(c)}</td><td class="n">${l.length}</td><td class="n">${Fmt.money(l.reduce((a, p) => a + num(p.amount), 0))}</td></tr>`).join('')}</tbody></table>
      <h3 style="margin:14px 0 8px">Receipts</h3><table class="stack"><thead><tr><th>Receipt</th><th>Date</th><th>Learner</th><th>Method</th><th>By</th><th class="n">Amount</th></tr></thead><tbody>
      ${list.map(p => { const s = DB.get('students', p.studentId); return `<tr><td>${esc(p.receiptNo)}</td><td>${Fmt.date(p.date)}</td><td>${esc(Stu.name(s))}<br><span class="muted">${esc(s ? s.level + ' ' + (s.stream || '') : '')}</span></td><td>${esc(p.method)} ${esc(p.ref)} ${Fin.flagPill(p)}</td><td>${esc(p.by)}</td><td class="n">${Fmt.money(p.amount)}</td></tr>`; }).join('')}
      <tr><th colspan="5">Total</th><th class="n">${Fmt.money(r.total)}</th></tr></tbody></table>`;
    UI.modal(this.label(r.k), html, { actions: [{ label: 'Print', run: () => { UI.print(`<div class="report">${UI.schoolHeader()}<h3>Cash report — ${esc(this.label(r.k))}</h3>${html}<p style="margin-top:30px">Checked by: ____________________ &nbsp; Banked: ____________________</p></div>`); return false; } }] });
  }
};
App.register({
  id: 'reports', title: 'Reports', order: 25, roles: ['bursar'],
  icon: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  render: root => Reports.render(root)
});
