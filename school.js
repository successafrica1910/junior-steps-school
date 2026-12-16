/* School profile — details, location, photo bank, video bank, curriculum, website and emails */
const School = {
  tab: 'profile', urls: [],
  async mediaGrid(root, kind) {
    this.urls.forEach(u => URL.revokeObjectURL(u)); this.urls = [];
    const items = DB.where('media', m => m.kind === kind).sort((a, b) => b.createdAt - a.createdAt);
    const admin = ['admin', 'clerk'].includes(App.user.role);
    root.innerHTML = `<div class="card"><div class="row" style="margin-bottom:12px"><h2 style="margin:0">${kind === 'photo' ? 'Photo bank' : 'Video bank'}</h2>
      ${admin ? `<label class="btn fit" style="color:var(--panel)">Add ${kind === 'photo' ? 'photos' : 'videos'}<input type="file" id="up" accept="${kind}/*" multiple hidden></label>${kind === 'video' ? '<button class="btn ghost fit" id="lnk">Add YouTube / web link</button>' : ''}` : ''}</div>
      <label style="max-width:320px;margin-bottom:12px">Album<select id="alb">${UI.opts([['', 'All albums'], ...[...new Set(items.map(i => i.album).filter(Boolean))]], this.album)}</select></label>
      <div class="gallery" id="gal">${items.length ? '' : `<p class="muted">No ${kind}s yet.</p>`}</div>
      <p class="muted" style="font-size:13px;margin-top:12px">Files are stored on this device. They go into a “Full backup” (Settings) but not into online sync, to save data bundles. Large videos fill device storage quickly — for long videos, upload to YouTube and add the link.</p></div>`;
    const gal = $('#gal', root);
    for (const m of items.filter(i => !this.album || i.album === this.album)) {
      const fig = document.createElement('figure');
      let media = '';
      if (m.link && UI.safeUrl(m.link)) media = `<a href="${esc(m.link)}" target="_blank" rel="noopener" style="display:grid;place-items:center;aspect-ratio:4/3;background:var(--brandbg);color:#fff;text-decoration:none;padding:10px;text-align:center">▶ Open video link</a>`;
      else { const blob = await DB.getBlob(m.id); if (blob) { const u = URL.createObjectURL(blob); this.urls.push(u); media = kind === 'photo' ? `<img src="${u}" alt="${esc(m.title)}" loading="lazy">` : `<video src="${u}" controls preload="metadata"></video>`; } else media = '<div class="empty">File not on this device</div>'; }
      fig.innerHTML = `${media}<figcaption><span>${esc(m.title)}<br><span class="muted">${esc(m.album || '')}</span></span>${admin ? `<button class="btn ghost sm" data-del="${esc(m.id)}" aria-label="Delete">✕</button>` : ''}</figcaption>`;
      gal.appendChild(fig);
    }
    $('#alb', root).onchange = e => { this.album = e.target.value; this.mediaGrid(root, kind); };
    const up = $('#up', root);
    up && (up.onchange = () => {
      const files = [...up.files]; if (!files.length) return;
      UI.modal('Add to ' + kind + ' bank', `<label>Album / event<input id="al" placeholder="e.g. Prize giving 2026" value="${esc(this.album || '')}"></label><p class="muted">${files.length} file(s), ${(files.reduce((a, f) => a + f.size, 0) / 1048576).toFixed(1)} MB</p>`, {
        actions: [{
          label: 'Save', run: async m => {
            const album = $('#al', m).value.trim();
            for (const f of files) { const rec = DB.put('media', { kind, title: f.name.replace(/\.[^.]+$/, ''), album, type: f.type, size: f.size }); await DB.putBlob(rec.id, f); }
            UI.toast('Saved ' + files.length + ' file(s)'); this.mediaGrid(root, kind);
          }
        }]
      });
    });
    const lnk = $('#lnk', root);
    lnk && (lnk.onclick = () => UI.modal('Add a video link', `<div class="form"><label class="full">Link<input id="lu" type="url" placeholder="https://youtube.com/..."></label><label>Title<input id="lt"></label><label>Album<input id="la"></label></div>`, { actions: [{ label: 'Save', run: m => { const link = $('#lu', m).value.trim(); if (!UI.safeUrl(link)) { UI.toast('Enter a full link starting with https://'); return false; } DB.put('media', { kind: 'video', link, title: $('#lt', m).value || 'Video', album: $('#la', m).value }); this.mediaGrid(root, kind); } }] }));
    $$('[data-del]', root).forEach(b => b.onclick = async () => { if (await UI.confirm('Delete', 'Delete this file from the bank?', 'Delete')) { await DB.delBlob(b.dataset.del); DB.del('media', b.dataset.del); this.mediaGrid(root, kind); } });
  },
  render(root) {
    const s = DB.settings.school, admin = ['admin', 'clerk'].includes(App.user.role), dis = admin ? '' : 'disabled';
    root.innerHTML = '<div id="sb"></div>';
    UI.tabs(root, [['profile', 'School details'], ['photos', 'Photo bank'], ['videos', 'Video bank'], ['curriculum', 'Curriculum']], this.tab, t => { this.tab = t; this.render(root); });
    const b = $('#sb', root);
    if (this.tab === 'photos') return this.mediaGrid(b, 'photo');
    if (this.tab === 'videos') return this.mediaGrid(b, 'video');
    if (this.tab === 'curriculum') {
      b.innerHTML = `<div class="g2">${['primary', 'secondary'].map(k => `<div class="card"><h2>${k === 'primary' ? 'Primary (ECD – Grade 7)' : 'Secondary (Form 1 – Upper 6)'}</h2>
        <p class="muted">Subjects offered: ${esc(DB.settings.subjects[k].join(', '))} <a href="#settings">change</a></p>
        <label>Curriculum notes, syllabus outline and learning areas<textarea id="cu-${k}" ${dis} style="min-height:260px">${esc(s.curriculum[k])}</textarea></label></div>`).join('')}</div>
        ${admin ? '<button class="btn" id="sc">Save curriculum</button>' : ''}`;
      const sc = $('#sc', b); sc && (sc.onclick = () => { s.curriculum.primary = $('#cu-primary', b).value; s.curriculum.secondary = $('#cu-secondary', b).value; DB.saveSettings(['school']); UI.toast('Curriculum saved'); });
      return;
    }
    const map = s.gps ? `https://www.google.com/maps?q=${encodeURIComponent(s.gps)}` : '';
    b.innerHTML = `<div class="card"><form class="form" id="spf">
      <label class="full">School name<input name="name" value="${esc(s.name)}" ${dis}></label>
      <label class="full">Motto<input name="motto" value="${esc(s.motto)}" ${dis}></label>
      <label class="full">Physical address / location<input name="address" value="${esc(s.address)}" ${dis} placeholder="Street, town, district, province"></label>
      <label>GPS coordinates<input name="gps" value="${esc(s.gps)}" ${dis} placeholder="-20.0637, 30.8277"></label>
      <label>Phone<input name="phone" value="${esc(s.phone)}" ${dis}></label>
      <label>Website<input name="website" type="url" value="${esc(s.website)}" ${dis} placeholder="https://"></label>
      <label class="full">Email addresses (one per line, e.g. info@, bursar@, head@)<textarea name="emails" ${dis}>${esc(s.emails.join('\n'))}</textarea></label></form>
      ${admin ? '<button class="btn" id="ssv" style="margin-top:12px">Save details</button>' : ''}</div>
      <div class="card"><h2>Quick links</h2><p>${UI.safeUrl(s.website) ? `Website: <a href="${esc(s.website)}" target="_blank" rel="noopener noreferrer">${esc(s.website)}</a><br>` : ''}
      ${s.emails.map(e => `Email: <a href="mailto:${esc(e)}">${esc(e)}</a>`).join('<br>')}${map ? `<br>Map: <a href="${esc(map)}" target="_blank" rel="noopener">Open location in Google Maps</a> (${esc(s.gps)})` : ''}</p></div>`;
    const sv = $('#ssv', b);
    sv && (sv.onclick = () => { const f = UI.formData($('#spf', b)); if (f.website && !UI.safeUrl(f.website)) { UI.toast('The website must start with https://'); return; } Object.assign(s, f, { emails: f.emails.split(/\s*\n\s*|,\s*/).filter(Boolean) }); DB.saveSettings(['school']); UI.toast('School details saved'); App.refresh(); });
  }
};
App.register({
  id: 'school', title: 'School profile', order: 40,
  icon: '<path d="M3 21h18"/><path d="M5 21V10l7-5 7 5v11"/><path d="M10 21v-5h4v5"/><path d="M12 5V2"/>',
  render: root => School.render(root)
});
