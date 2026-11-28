/* Settings — term, classes, subjects, grading, users, backup & sync, modules */
const Settings = {
  tab: 'general',
  async fullBackup() {
    const out = DB.exportAll(); out.blobs = {};
    for (const m of DB.all('media').filter(m => !m.link)) {
      const b = await DB.getBlob(m.id); if (!b) continue;
      out.blobs[m.id] = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
    }
    return out;
  },
  async restore(obj, merge) {
    DB.importAll(obj, merge);
    for (const [id, url] of Object.entries(obj.blobs || {})) { const b = await (await fetch(url)).blob(); await DB.putBlob(id, b); }
  },
  render(root) {
    const S = DB.settings, show = t => { this.tab = t; this.render(root); };
    root.innerHTML = '<div id="stb"></div>'; const b = $('#stb', root);
    if (App.user.role !== 'admin') this.tab = 'users';
    UI.tabs(root, App.user.role === 'admin' ? [['general', 'Term & general'], ['classes', 'Grades & classes'], ['subjects', 'Subjects & grading'], ['users', 'Users'], ['backup', 'Backup & sync'], ['modules', 'Modules']] : [['users', 'My account']], this.tab, show);
    const saveBtn = id => `<div class="row" style="margin-top:12px"><span></span><button class="btn fit" id="${id}">Save</button></div>`;

    if (this.tab === 'general') {
      b.innerHTML = `<div class="card"><h2>Current academic term</h2><div class="form">
        <label>Year<input id="gy" type="number" value="${S.year}"></label><label>Term<select id="gt">${UI.opts([1, 2, 3], S.term)}</select></label>
        <label>This device's letter<input id="gd" value="${esc(DB.device.code)}" maxlength="3"></label>
        <label>Currency<select id="gc">${UI.opts([['USD', 'US dollar ($)'], ['ZiG', 'Zimbabwe Gold (ZiG)'], ['ZAR', 'South African rand'], ['BWP', 'Botswana pula']], S.currency)}</select></label></div>
        <p class="muted">Each device needs a different letter; it is part of every receipt, invoice and admission number made here. The current term is used for new invoices, payments and marks entry. Use “Year-end promotion” on the Learners page to move everyone up a grade at the end of the year.</p>${saveBtn('sg')}</div>`;
      $('#sg', b).onclick = () => { S.year = +$('#gy', b).value; S.term = +$('#gt', b).value; S.currency = $('#gc', b).value; DB.setDeviceCode($('#gd', b).value); DB.saveSettings(); App.refresh(); UI.toast('Saved'); };
    }
    if (this.tab === 'classes') {
      b.innerHTML = `<div class="card"><h2>Grades, forms and class streams</h2><p class="muted">Streams separated by commas, e.g. A, B, C or Blue, Red.</p><div class="scroll"><table><thead><tr><th>Grade / Form</th><th>School</th><th>Stage</th><th>Streams</th></tr></thead><tbody>
        ${S.levels.map((l, i) => `<tr><td>${esc(l.id)}</td><td>${l.school === 'primary' ? 'Primary' : 'Secondary'}</td><td>${esc(l.stage)}</td><td><input data-i="${i}" value="${esc(l.streams.join(', '))}" style="width:100%"></td></tr>`).join('')}</tbody></table></div>${saveBtn('scl')}</div>`;
      $('#scl', b).onclick = () => { $$('[data-i]', b).forEach(i => { S.levels[+i.dataset.i].streams = i.value.split(',').map(x => x.trim()).filter(Boolean); if (!S.levels[+i.dataset.i].streams.length) S.levels[+i.dataset.i].streams = ['A']; }); DB.saveSettings(); UI.toast('Saved'); };
    }
    if (this.tab === 'subjects') {
      b.innerHTML = `<div class="g2">${['primary', 'secondary'].map(k => `<div class="card"><h2>${k === 'primary' ? 'Primary' : 'Secondary'} subjects</h2>
        <label>One subject per line<textarea id="sub-${k}" style="min-height:200px">${esc(S.subjects[k].join('\n'))}</textarea></label>
        <h2 style="margin-top:14px">${k === 'primary' ? 'Primary' : 'Secondary'} grading scale</h2><p class="muted">Lowest mark for each grade, highest first: <b>mark, grade, description</b></p>
        <textarea id="gr-${k}" style="min-height:150px;width:100%">${esc(S.grading[k].map(g => g.join(', ')).join('\n'))}</textarea></div>`).join('')}</div>${saveBtn('ssu')}`;
      $('#ssu', b).onclick = () => {
        for (const k of ['primary', 'secondary']) {
          S.subjects[k] = $(`#sub-${k}`, b).value.split('\n').map(x => x.trim()).filter(Boolean);
          const g = $(`#gr-${k}`, b).value.split('\n').map(l => l.split(',').map(x => x.trim())).filter(l => l[0] !== '' && !isNaN(l[0])).map(([m, g, d]) => [+m, g || '', d || '']).sort((a, c) => c[0] - a[0]);
          if (g.length) S.grading[k] = g;
        }
        DB.saveSettings(); UI.toast('Saved');
      };
    }
    if (this.tab === 'users') {
      const admin = App.user.role === 'admin';
      b.innerHTML = `<div class="card"><h2>Users</h2><p class="muted">Administrator: everything. Bursar: fees, learners. Teacher: learners, marks, reports. Front office: enrolment, school profile.</p>
        <table class="stack"><thead><tr><th>Name</th><th>Role</th><th></th></tr></thead><tbody>${S.users.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(ROLES[u.role])}</td><td class="right">${admin || u.id === App.user.id ? `<button class="btn ghost sm" data-pin="${esc(u.id)}">Change PIN</button>` : ''} ${admin && u.id !== App.user.id ? `<button class="btn ghost sm" data-rm="${esc(u.id)}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table>
        ${admin ? `<h2 style="margin-top:16px">Add a user</h2><form class="form" id="nu"><label>Name<input name="name" required></label><label>Role<select name="role">${UI.opts(Object.entries(ROLES))}</select></label><label>PIN<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" required></label><div class="full"><button class="btn">Add user</button></div></form>` : ''}</div>`;
      const nu = $('#nu', b); nu && (nu.onsubmit = async e => { e.preventDefault(); const f = UI.formData(nu); S.users.push({ id: uid(), name: f.name, role: f.role, pin: await hashPin(f.pin) }); DB.saveSettings(); this.render(root); UI.toast('User added'); });
      $$('[data-rm]', b).forEach(x => x.onclick = async () => { if (await UI.confirm('Remove user', 'Remove this user?', 'Remove')) { S.users = S.users.filter(u => u.id !== x.dataset.rm); DB.saveSettings(); this.render(root); } });
      $$('[data-pin]', b).forEach(x => x.onclick = () => UI.modal('Change PIN', '<label>New PIN (4–8 digits)<input id="np" type="password" inputmode="numeric"></label>', { actions: [{ label: 'Save', run: async m => { const v = $('#np', m).value; if (!/^\d{4,8}$/.test(v)) { UI.toast('PIN must be 4–8 digits'); return false; } S.users.find(u => u.id === x.dataset.pin).pin = await hashPin(v); DB.saveSettings(); UI.toast('PIN changed'); } }] }));
    }
    if (this.tab === 'backup') {
      const s = S.sync;
      b.innerHTML = `<div class="g2"><div class="card"><h2>Backup</h2><p class="muted">Everything is saved on this device as you work, with or without internet. Make a backup at least weekly and keep it on a flash drive or Google Drive.</p>
        <div class="row"><button class="btn fit" id="bk">Download backup</button><button class="btn ghost fit" id="bkf">Full backup with photos & videos</button><button class="btn ghost fit" id="bkc">Copy backup text</button></div>
        <h2 style="margin-top:18px">Restore or merge</h2><p class="muted">“Merge” combines another device's data with this one (newest change wins). “Replace” wipes this device first.</p>
        <div class="row"><label>Backup file<input type="file" id="rf" accept=".json,application/json"></label></div>
        <label style="margin-top:8px">…or paste backup text<textarea id="rt" style="width:100%"></textarea></label>
        <div class="row" style="margin-top:8px"><button class="btn fit" id="rm">Merge into this device</button><button class="btn warn fit" id="rr">Replace all data</button></div></div>
        <div class="card"><h2>Online sync (optional)</h2><p class="muted">Connect a sync server so the office PC, bursar's laptop and head's phone share one set of records. Each device keeps working offline and syncs when internet returns. See README for a ready server.</p>
        <div class="form"><label class="full">Sync server URL<input id="su" type="url" value="${esc(s.url)}" placeholder="https://your-server/api/sync"></label><label class="full">Access token<input id="sk" type="password" value="${esc(s.token)}"></label></div>
        <p class="muted">Last sync: ${s.last ? new Date(s.last).toLocaleString() : 'never'}</p>
        <div class="row"><button class="btn fit" id="ss">Save</button><button class="btn ghost fit" id="sn">Sync now</button></div></div></div>`;
      const stamp = () => `junior-steps-backup-${today()}.json`;
      $('#bk', b).onclick = () => UI.download(stamp(), JSON.stringify(DB.exportAll()));
      $('#bkf', b).onclick = async () => { UI.toast('Preparing full backup…'); UI.download('full-' + stamp(), JSON.stringify(await this.fullBackup())); };
      $('#bkc', b).onclick = () => navigator.clipboard.writeText(JSON.stringify(DB.exportAll())).then(() => UI.toast('Backup copied'), () => UI.toast('Copy blocked'));
      const read = async () => { const f = $('#rf', b).files[0]; const t = f ? await f.text() : $('#rt', b).value; return JSON.parse(t); };
      const go = async merge => { try { const o = await read(); if (!merge && !await UI.confirm('Replace all data', 'This wipes everything on this device and loads the backup.', 'Replace')) return; await this.restore(o, merge); UI.toast('Data restored'); App.refresh(); } catch (e) { UI.toast('Could not read backup: ' + e.message); } };
      $('#rm', b).onclick = () => go(true); $('#rr', b).onclick = () => go(false);
      $('#ss', b).onclick = () => { s.url = $('#su', b).value.trim(); s.token = $('#sk', b).value.trim(); DB.saveSettings(); UI.toast('Sync settings saved'); };
      $('#sn', b).onclick = () => s.url ? Sync.run() : UI.toast('Enter a sync server URL first');
    }
    if (this.tab === 'modules') {
      b.innerHTML = `<div class="card"><h2>Modules</h2><p class="muted">Each part of the system is a module. Switch off ones you don't use, or add new ones — see “Adding functions” below.</p>
        <table><tbody>${App.modules.map(m => `<tr><td>${ICON(m.icon || '').replace('<svg', '<svg style="width:20px;height:20px;vertical-align:middle"')} ${esc(m.title)}</td><td class="muted">${esc(m.id)}</td><td class="right">${['dashboard', 'settings'].includes(m.id) ? '<span class="pill">Core</span>' : `<label style="display:inline"><input type="checkbox" data-mod="${esc(m.id)}" ${S.disabled[m.id] ? '' : 'checked'} style="min-height:auto;width:22px;height:22px;vertical-align:middle"> On</label>`}</td></tr>`).join('')}</tbody></table>
        <h2 style="margin-top:18px">Adding functions</h2><p>Create a file in the <b>modules</b> folder, add one <code>&lt;script&gt;</code> line for it in <b>index.html</b> and <b>sw.js</b>, and call <code>App.register({ id, title, icon, roles, render(root) })</code>. A module can also add a dashboard card (<code>dashboard(root)</code>) and a tab on every learner's profile (<code>studentTab</code>). <b>modules/attendance.js</b> is a working example; the README lists ideas like library, transport, timetables, SMS reminders and staff payroll.</p></div>`;
      $$('[data-mod]', b).forEach(c => c.onchange = () => { S.disabled[c.dataset.mod] = !c.checked; DB.saveSettings(); App.refresh(); });
    }
  }
};
App.register({
  id: 'settings', title: 'Settings', order: 99, roles: ['admin', 'bursar', 'teacher', 'clerk'],
  icon: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  render: root => Settings.render(root)
});
