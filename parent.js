{
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const out = document.getElementById('out');
const money = (v, c) => (c === 'USD' ? '$' : c + ' ') + Number(v).toFixed(2);
document.getElementById('f').addEventListener('submit', async e => {
  e.preventDefault();
  out.innerHTML = '<div class="card muted">Checking…</div>';
  try {
    const r = await fetch('api/parent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adm: document.getElementById('adm').value, code: document.getElementById('code').value }) });
    const d = await r.json();
    if (d.school && d.school.name) document.getElementById('sn').textContent = d.school.name;
    if (d.error) { out.innerHTML = `<div class="card"><div class="msg">${esc(d.error)}</div></div>`; return; }
    const who = `<div class="card"><div class="row"><div><h2 style="margin:0">${esc(d.learner)}</h2><span class="muted">${esc(d.admNo)} · ${esc(d.level)} ${esc(d.stream)}</span></div>${d.withheld ? '' : '<button class="ghost noprint" id="pr">Print / save PDF</button>'}</div></div>`;
    if (d.withheld) { out.innerHTML = who + `<div class="card"><div class="msg">Results are held back because the school fees account has a balance of <b>${money(d.balance, d.currency)}</b>. Please settle the balance with the school bursar; results will show here as soon as the payment is recorded.</div></div>`; return; }
    if (!d.reports.length) { out.innerHTML = who + '<div class="card muted">No results have been published for this learner yet.</div>'; return; }
    out.innerHTML = who + d.reports.map(t => `<div class="card report"><div class="row"><div><h2>${t.year} Term ${t.term}</h2><span class="muted">Position in class: ${esc(t.position || '—')}</span></div>
      <div style="text-align:right"><div class="big">${t.average == null ? '—' : t.average.toFixed(1) + '%'}</div><span class="muted">${esc(t.overall[0])} ${esc(t.overall[1])}</span></div></div>
      <table><thead><tr><th>Subject</th><th class="n">Mark</th><th>${t.school === 'primary' ? 'Unit' : 'Grade'}</th><th>Comment</th></tr></thead><tbody>
      ${t.subjects.map(s => `<tr><td>${esc(s.subject)}</td><td class="n">${esc(s.mark)}</td><td>${esc(s.grade)}</td><td>${esc(s.comment)}</td></tr>`).join('')}</tbody></table>
      ${t.teacher ? `<p><b>Class teacher:</b> ${esc(t.teacher)}</p>` : ''}${t.head ? `<p><b>Head:</b> ${esc(t.head)}</p>` : ''}${t.nextTerm ? `<p><b>Next term begins:</b> ${esc(t.nextTerm)}</p>` : ''}</div>`).join('');
    const pr = document.getElementById('pr'); pr && pr.addEventListener('click', () => { try { window.print(); } catch (x) { } });
  } catch (err) {
    out.innerHTML = '<div class="card"><div class="msg">Could not reach the school results service. Check your internet connection and try again.</div></div>';
  }
});
}

{
const esc2 = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
document.getElementById('rcf').addEventListener('submit', async e => {
  e.preventDefault(); const out = document.getElementById('rout'); out.textContent = 'Checking…';
  try {
    const r = await fetch('api/receipt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ receiptNo: document.getElementById('rno').value.trim(), amount: document.getElementById('ramt').value }) });
    const d = await r.json();
    out.innerHTML = d.valid ? `<div class="good"><b>Genuine.</b> ${esc2(d.message)}<br>Learner: ${esc2(d.learner)} · Date: ${esc2(d.date)}</div>` : `<div class="msg">${esc2(d.message || d.error || 'Not found.')}</div>`;
  } catch (x) { out.innerHTML = '<div class="msg">Could not reach the school service. Check your internet connection.</div>'; }
});
}
