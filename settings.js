/* Settings — term, classes, subjects, grading, users & devices (server), my account, sync & backup, modules */
const Settings = {
  tab: 'general',
  render(root) {
    const S = DB.settings, admin = App.is(), show = t => { this.tab = t; this.render(root); };
    const tabs = admin ? [['general', 'Term & general'], ['classes', 'Grades & classes'], ['subjects', 'Subjects & grading'], ['users', 'Users & devices'], ['me', 'My account'], ['sync', 'Sync & backup'], ['modules', 'Modules']] : [['me', 'My account'], ['sync', 'Sync & backup']];
    if (!tabs.some(t => t[0] === this.tab)) this.tab = tabs[0][0];
    root.innerHTML = '<div id="stb"></div>'; const b = $('#stb', root);
    UI.tabs(root, tabs, this.tab, show);
    const saveBtn = id => `<div class="row" style="margin-top:12px"><span></span><button class="btn fit" id="${id}">Save</button></div>`;
    const online = fn => navigator.onLine ? fn() : (b.innerHTML = '<div class="card empty">This needs an internet connection.</div>');

    if (this.tab === 'general') {
      b.innerHTML = `<div class="card"><h2>Current academic term</h2><div class="form">
        <label>Year<input id="gy" type="number" value="${S.year}"></label><label>Term<select id="gt">${UI.opts([1, 2, 3], S.term)}</select></label>
        <label>Currency<select id="gc">${UI.opts([['USD', 'US dollar ($)'], ['ZiG', 'Zimbabwe Gold (ZiG)'], ['ZAR', 'South African rand'], ['BWP', 'Botswana pula']], S.currency)}</select></label></div>
        <p class="muted">This device's letter is <b>${esc(DB.device.code || '—')}</b> (given by the server; it goes into every receipt, invoice and admission number made here).</p>${saveBtn('sg')}</div>`;
      $('#sg', b).onclick = () => { S.year = +$('#gy', b).value; S.term = +$('#gt', b).value; S.currency = $('#gc', b).value; DB.saveSettings(['year', 'term', 'currency']); App.refresh(); UI.toast('Saved'); };
    }
    if (this.tab === 'classes') {
      b.innerHTML = `<div class="card"><h2>Grades, forms and class streams</h2><p class="muted">Streams separated by commas, e.g. A, B, C or Blue, Red.</p><div class="scroll"><table><thead><tr><th>Grade / Form</th><th>School</th><th>Stage</th><th>Streams</th></tr></thead><tbody>
        ${S.levels.map((l, i) => `<tr><td>${esc(l.id)}</td><td>${l.school === 'primary' ? 'Primary' : 'Secondary'}</td><td>${esc(l.stage)}</td><td><input data-i="${i}" value="${esc(l.streams.join(', '))}" style="width:100%"></td></tr>`).join('')}</tbody></table></div>${saveBtn('scl')}</div>`;
      $('#scl', b).onclick = () => { $$('[data-i]', b).forEach(i => { const l = S.levels[+i.dataset.i]; l.streams = i.value.split(',').map(x => x.trim()).filter(Boolean); if (!l.streams.length) l.streams = ['A']; }); DB.saveSettings(['levels']); UI.toast('Saved'); };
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
        DB.saveSettings(['subjects', 'grading']); UI.toast('Saved');
      };
    }
    if (this.tab === 'users') online(async () => {
      b.innerHTML = '<div class="card empty">Loading…</div>';
      let users, devices; try { [{ users }, { devices }] = await Promise.all([api('/users', {}, App.user.token), api('/devices', {}, App.user.token)]); } catch (e) { b.innerHTML = `<div class="card lock">${esc(e.message)}</div>`; return; }
      b.innerHTML = `<div class="card"><h2>Users</h2><p class="muted">Administrator: everything, approves discounts and reversals. Bursar: fees and payments. Teacher: marks, reports, registers. Front office: enrolment and school profile. Keep at least two administrators (for example the head and the deputy) so that approvals can be made by someone other than the person who asked.</p>
        <div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Last sign-in</th><th></th></tr></thead><tbody>${users.map(u => `<tr><td>${esc(u.name)} ${u.disabled ? '<span class="pill bad">Disabled</span>' : ''}${u.mustChange ? ' <span class="pill">Must change PIN</span>' : ''}</td><td>${esc(u.username)}</td><td><select data-role="${esc(u.id)}">${UI.opts(Object.entries(ROLES), u.role)}</select></td><td>${esc(Fmt.time(u.lastLogin))}</td>
          <td class="right"><button class="btn ghost sm" data-reset="${esc(u.id)}">Reset PIN</button> <button class="btn ghost sm" data-unlock="${esc(u.id)}">Unlock</button> <button class="btn ghost sm" data-dis="${esc(u.id)}" data-v="${u.disabled ? 0 : 1}">${u.disabled ? 'Enable' : 'Disable'}</button></td></tr>`).join('')}</tbody></table></div>
        <h2 style="margin-top:16px">Add a user</h2><form class="form" id="nu"><label>Full name<input name="name" required></label><label>Username<input name="username" required pattern="[A-Za-z0-9]{3,24}" autocapitalize="none"></label><label>Role<select name="role">${UI.opts(Object.entries(ROLES))}</select></label>
        <label>Starting PIN (6–12 digits)<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6,12}" required></label><div class="full"><button class="btn">Add user</button> <span class="muted">They must choose their own PIN at first sign-in.</span></div></form></div>
        <div class="card"><h2>Devices</h2><p class="muted">Every phone or computer that has signed in. Block a device at once if it is lost, stolen or sold — it can no longer sync or sign in.</p>
        <div class="scroll"><table class="stack"><thead><tr><th>Letter</th><th>Device</th><th>Last used</th><th>Last user</th><th></th></tr></thead><tbody>${devices.sort((a, c) => (c.lastSeen || '').localeCompare(a.lastSeen || '')).map(d => `<tr><td><b>${esc(d.code)}</b></td><td>${esc(d.name)} ${d.revoked ? '<span class="pill bad">Blocked</span>' : ''}</td><td>${esc(Fmt.time(d.lastSeen))}</td><td>${esc(d.lastUser)}</td><td class="right">${d.id === DB.device.id ? '<span class="pill">This device</span>' : `<button class="btn ghost sm" data-dev="${esc(d.id)}" data-v="${d.revoked ? 0 : 1}">${d.revoked ? 'Unblock' : 'Block'}</button>`}</td></tr>`).join('')}</tbody></table></div></div>`;
      const call = async (path, payload, msg) => { try { await api(path, { method: 'POST', body: JSON.stringify(payload) }, App.user.token); UI.toast(msg); this.render(root); } catch (e) { UI.toast(e.message); } };
      $('#nu', b).onsubmit = e => { e.preventDefault(); call('/users', UI.formData(e.target), 'User added'); };
      $$('[data-role]', b).forEach(s => s.onchange = () => call('/users/' + s.dataset.role, { role: s.value }, 'Role changed'));
      $$('[data-unlock]', b).forEach(x => x.onclick = () => call('/users/' + x.dataset.unlock, { unlock: true }, 'Account unlocked'));
      $$('[data-dis]', b).forEach(x => x.onclick = async () => { if (await UI.confirm(x.dataset.v === '1' ? 'Disable user' : 'Enable user', x.dataset.v === '1' ? 'They will be signed out everywhere and cannot sign in.' : 'They will be able to sign in again.', 'Yes')) call('/users/' + x.dataset.dis, { disabled: x.dataset.v === '1' }, 'Saved'); });
      $$('[data-dev]', b).forEach(x => x.onclick = async () => { if (await UI.confirm(x.dataset.v === '1' ? 'Block device' : 'Unblock device', x.dataset.v === '1' ? 'This device will be signed out and refused by the server. Changes on it that were not yet synced cannot be sent.' : 'This device will be allowed to sign in again.', 'Yes')) call('/devices/' + x.dataset.dev, { revoked: x.dataset.v === '1' }, 'Saved'); });
      $$('[data-reset]', b).forEach(x => x.onclick = () => UI.modal('Reset PIN', '<label>New starting PIN (6–12 digits)<input id="np" type="password" inputmode="numeric"></label><p class="muted">Give it to the person privately. They must change it when they sign in.</p>', { actions: [{ label: 'Reset', run: async m => { const v = $('#np', m).value; if (!/^\d{6,12}$/.test(v)) { UI.toast('The PIN must be 6–12 digits'); return false; } await call('/users/' + x.dataset.reset, { pin: v }, 'PIN reset'); } }] }));
    });
    if (this.tab === 'me') {
      b.innerHTML = `<div class="card"><h2>${esc(App.user.name)}</h2><p class="muted">Username <b>${esc(App.user.username)}</b> · ${esc(ROLES[App.user.role])} · device ${esc(DB.device.code)}</p>
        <form class="form" id="cp" style="margin-top:12px"><label>Current PIN<input name="old" type="password" inputmode="numeric" required></label><label>New PIN (6–12 digits)<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6,12}" required></label><label>Repeat new PIN<input name="pin2" type="password" inputmode="numeric" required></label><div class="full"><button class="btn">Change my PIN</button></div></form></div>`;
      $('#cp', b).onsubmit = async e => {
        e.preventDefault(); const f = UI.formData(e.target); if (f.pin !== f.pin2) return UI.toast('The two new PINs do not match');
        try { await api('/me/pin', { method: 'POST', body: JSON.stringify({ old: f.old, pin: f.pin }) }, App.user.token); const u = DB.auth.users[App.user.username]; u.verifier = await pbkdf2(f.pin, u.salt); await DB._put('auth', DB.auth); UI.toast('PIN changed. You are signed out on your other devices.'); e.target.reset(); } catch (x) { UI.toast(x.message); }
      };
    }
    if (this.tab === 'sync') {
      const out = DB.outbox, rej = DB.rejected;
      b.innerHTML = `<div class="g2"><div class="card"><h2>Sync</h2><p>${navigator.onLine ? 'Online.' : 'Offline.'} Last sync: <b>${esc(DB.meta.lastSync ? Fmt.time(DB.meta.lastSync) : 'never')}</b>.</p>
        <p>${out.length ? `<b>${out.length}</b> change(s) are saved on this device and waiting to be sent. They are kept until the server confirms them.` : 'Everything on this device has reached the server.'}</p>
        <div class="row"><button class="btn fit" id="sn">Sync now</button><button class="btn ghost fit" id="dl">Download this device's copy</button></div>
        <p class="muted" style="font-size:13px">The device copy is a safety net if this device cannot reach the server for a long time. It contains no PINs or passwords. Give it to an administrator if asked.</p></div>
        <div class="card"><h2>Refused changes</h2>${rej.length ? `<p class="muted">The server refused these changes (for example a permission or a locked term). They were not applied. Ask an administrator if one should have been allowed.</p><div class="scroll"><table class="stack"><thead><tr><th>When</th><th>What</th><th>Reason</th></tr></thead><tbody>${rej.slice(0, 50).map(r => `<tr><td>${esc(Fmt.time(r.at))}</td><td>${esc((r.op && (r.op.kind + ' ' + (r.op.c || r.op.what || ''))) || '')}</td><td>${esc(r.reason)}</td></tr>`).join('')}</tbody></table></div><button class="btn ghost sm" id="clr" style="margin-top:8px">Clear this list</button>` : '<p class="muted">None.</p>'}</div></div>
        ${admin ? `<div class="card"><h2>Server backup (administrators)</h2><p class="muted">The server keeps a dated backup every day for 60 days, and Render takes its own daily snapshot. Download a full backup weekly and keep it somewhere safe and private (it holds all learner and money records).</p>
        <div class="row"><button class="btn fit" id="sb">Download server backup</button></div>
        <h2 style="margin-top:18px">Restore the server from a backup</h2><p class="muted">Only in an emergency. The current data is saved first, so a restore can itself be undone.</p>
        <div class="row"><label>Backup file<input type="file" id="rf" accept=".gz,.json"></label><label>Type RESTORE to confirm<input id="rc" autocomplete="off"></label><button class="btn warn fit" id="rs">Restore</button></div></div>` : ''}`;
      $('#sn', b).onclick = () => Sync.run();
      $('#dl', b).onclick = () => UI.download(`junior-steps-device-${DB.device.code}-${today()}.json`, JSON.stringify(DB.exportLocal()));
      $('#clr', b) && ($('#clr', b).onclick = () => { DB.rejected = []; DB.flush('rejected'); this.render(root); });
      $('#sb', b) && ($('#sb', b).onclick = async () => { try { const r = await api('/backup', { raw: true }, App.user.token); UI.download(`junior-steps-server-backup-${today()}.json.gz`, await r.blob()); } catch (e) { UI.toast(e.message); } });
      $('#rs', b) && ($('#rs', b).onclick = async () => {
        const f = $('#rf', b).files[0]; if (!f) return UI.toast('Choose a backup file'); if ($('#rc', b).value !== 'RESTORE') return UI.toast('Type RESTORE to confirm');
        try { await api('/restore', { method: 'POST', body: f, headers: { 'x-confirm': 'RESTORE' } }, App.user.token); DB.meta.seq = 0; for (const c of COLLECTIONS) if (c !== 'media') DB.data[c] = []; await Sync.run(); UI.toast('Server restored'); } catch (e) { UI.toast(e.message); }
      });
    }
    if (this.tab === 'modules') {
      b.innerHTML = `<div class="card"><h2>Modules</h2><p class="muted">Each part of the system is a module. Switch off ones you don't use.</p>
        <table><tbody>${App.modules.map(m => `<tr><td>${ICON(m.icon || '').replace('<svg', '<svg style="width:20px;height:20px;vertical-align:middle"')} ${esc(m.title)}</td><td class="muted">${esc(m.id)}</td><td class="right">${['dashboard', 'settings', 'audit'].includes(m.id) ? '<span class="pill">Core</span>' : `<label style="display:inline"><input type="checkbox" data-mod="${esc(m.id)}" ${S.disabled[m.id] ? '' : 'checked'} style="min-height:auto;width:22px;height:22px;vertical-align:middle"> On</label>`}</td></tr>`).join('')}</tbody></table>
        <h2 style="margin-top:18px">Adding functions</h2><p>New sections are added as module files (see attendance.js for an example). New kinds of records also need a rule on the server (server.js → putRecord), so that the server keeps checking who may change what.</p></div>`;
      $$('[data-mod]', b).forEach(c => c.onchange = () => { S.disabled[c.dataset.mod] = !c.checked; DB.saveSettings(['disabled']); App.refresh(); });
    }
  }
};
App.register({
  id: 'settings', title: 'Settings', order: 99,
  icon: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  render: root => Settings.render(root)
});
