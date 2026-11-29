'use strict';
// Admin: users & roles, clinic settings (reminder days, WhatsApp templates), backups/exports, audit log, data reset.
(function () {
  const { h, $, $$ } = App;

  App.route('admin', async (el) => {
    const [users, backups, audit] = await Promise.all([App.get('/admin/users'), App.get('/admin/backups'), App.get('/admin/audit')]);
    const s = App.state.cfg.settings; const me = App.state.user;
    const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
    App.html(el, h`<div class="page-head"><div><h1>Admin</h1><div class="sub">Staff access, reminders, backups and privacy controls.</div></div>${App.state.cfg.login_required ? h`<button class="btn" id="mypw">🔑 Change my password</button>` : ''}</div>
      <div class="cols"><div class="stack">
      <div class="card"><h2>👤 Staff & roles <button class="btn sm primary" id="uadd">＋ Add user</button></h2>
        <div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>
        ${users.map(u => h`<tr><td><b>${u.name}</b></td><td>${u.username}</td><td><span class="pill ${u.role === 'admin' ? 'violet' : u.role === 'doctor' ? 'blue' : 'grey'}">${u.role}</span></td><td>${u.active ? h`<span class="pill green">Active</span>` : h`<span class="pill red">Disabled</span>`}</td><td><button class="btn sm" data-uedit="${u.id}">Edit</button></td></tr>`)}</tbody></table></div>
        <p class="small muted">Admin: everything · Doctor: patients, analytics, reports, deletions · Staff (reception): registration, daily entry and follow-ups only (no analytics, reports or exports).</p></div>
      <div class="card"><h2>🔔 Reminders & WhatsApp message</h2><form id="sf" class="stack"><div class="form-grid"><div class="span2"><label>Clinic name</label><input name="clinic_name" value="${s.clinic_name}" maxlength="100"></div>
        <div><label>Reminder days before visit</label><input type="number" name="reminder_days" min="0" max="60" value="${s.reminder_days}"></div></div>
        <div><label>WhatsApp message — upcoming visit</label><textarea name="wa_template" rows="3">${s.wa_template}</textarea></div>
        <div><label>WhatsApp message — overdue follow-up</label><textarea name="wa_template_overdue" rows="3">${s.wa_template_overdue}</textarea></div>
        <p class="small muted">Placeholders: {name} {clinic} {procedure} {date} {session}. Messages are only opened for your review — never sent automatically. The reminder-days setting applies to follow-ups created from now on.</p>
        <div><button class="btn primary">Save settings</button></div></form></div>
      <div class="card"><h2>🧾 Audit log <span class="small muted">last 200 events</span></h2><div class="tbl-wrap" style="max-height:340px;overflow:auto"><table><thead><tr><th>When (UTC)</th><th>User</th><th>Action</th><th>Detail</th></tr></thead><tbody>
        ${audit.map(a => h`<tr><td class="nowrap small">${a.at}</td><td>${a.username || '—'}</td><td>${a.action}${a.entity ? ' · ' + a.entity + (a.entity_id ? ' ' + a.entity_id : '') : ''}</td><td class="small muted">${a.detail || ''}</td></tr>`)}</tbody></table></div></div>
      </div><div class="stack">
      <div class="card"><h2>📲 Share this app (QR code)</h2><div style="text-align:center"><div id="qr" style="display:inline-block;background:#fff;padding:10px;border-radius:12px"></div>
        <p class="small muted" id="qrurl" style="word-break:break-all;margin:8px 0"></p></div>
        <div class="row"><button class="btn" id="qrcopy">Copy link</button><a class="btn wa" id="qrwa" target="_blank" rel="noopener">💬 Send on WhatsApp</a><button class="btn" id="qrprint">🖨 Print</button></div>
        <p class="small muted">Scan with the phone camera to open the app. On iPhone: Share → Add to Home Screen. The code shows the address you are using right now — open Admin from the live (deployed) address to get the right one.</p></div>
      <div class="card"><h2>💾 Backups & export</h2><p class="small muted">A full database snapshot is created automatically every day (the last 30 are kept). Download a copy regularly and keep it somewhere safe (Google Drive / external disk).</p>
        <div class="row" style="margin-bottom:10px"><button class="btn primary" id="bnow">Back up now</button><button class="btn" id="ex1">⬇ All records (Excel)</button><button class="btn" id="ex2">⬇ JSON</button></div>
        <div class="tbl-wrap" style="max-height:260px;overflow:auto"><table><tbody>${backups.length ? backups.slice(0, 15).map(b => h`<tr><td class="small">${b.file}<div class="muted">${kb(b.size)}</div></td><td class="right"><button class="btn sm" data-b="${b.file}">⬇</button></td></tr>`) : h`<tr><td class="muted">No backups yet.</td></tr>`}</tbody></table></div></div>
      <div class="card"><h2>🔒 Privacy & data protection</h2><ul class="small" style="padding-left:18px;margin:0;line-height:1.7"><li>Patient consent is recorded at registration (DPDP Act, 2023).</li><li>Every sign-in, view, export and change is logged above.</li><li>Role-based access; sessions expire after 12 h of inactivity.</li><li>Data is stored server-side (not in the browser) and served over HTTPS.</li><li>Patients may request correction or erasure — use Patient → Edit / Delete (admin).</li></ul></div>
      <div class="card"><h2 style="color:var(--red)">⚠ Danger zone</h2><p class="small muted">Remove ALL patients, visits and follow-ups — e.g. to clear the sample data before real use. A backup is taken first.</p><button class="btn danger" id="clr">Clear all patient data…</button></div>
      </div></div>`);

    if ($('#mypw', el)) $('#mypw', el).onclick = () => App.changePasswordModal();
    $('#sf', el).onsubmit = async e => { e.preventDefault(); const d = App.formData(e.target); try { await App.put('/admin/settings', d); App.state.cfg = await App.get('/config'); App.toast('Settings saved', 'ok'); } catch (ex) { App.err(ex); } };
    const url = location.origin + '/';
    const q = qrcode(0, 'M'); q.addData(url); q.make(); $('#qr', el).innerHTML = q.createSvgTag({ cellSize: 5, margin: 0, scalable: true });
    $('#qr svg', el).style.cssText = 'width:200px;height:200px'; $('#qrurl', el).textContent = url;
    $('#qrwa', el).href = 'https://wa.me/?text=' + encodeURIComponent('Clinic Patient Follow-up app: ' + url + '\n(iPhone: open in Safari → Share → Add to Home Screen)');
    $('#qrcopy', el).onclick = () => navigator.clipboard.writeText(url).then(() => App.toast('Link copied', 'ok')).catch(() => App.toast(url));
    $('#qrprint', el).onclick = () => window.print();
    $('#bnow', el).onclick = async () => { try { await App.post('/admin/backups'); App.toast('Backup created', 'ok'); App.render(); } catch (e) { App.err(e); } };
    $('#ex1', el).onclick = () => App.download('/admin/export/all?format=xlsx'); $('#ex2', el).onclick = () => App.download('/admin/export/all?format=json');
    $$('[data-b]', el).forEach(b => b.onclick = () => App.download('/admin/backups/' + encodeURIComponent(b.dataset.b)));
    $('#clr', el).onclick = () => {
      const m = App.modal('Clear all patient data', h`<p>This deletes <b>every patient, visit, payment and follow-up</b>. Users and settings are kept. A backup is saved first.</p><label>Type DELETE to confirm</label><input id="cdel" autocomplete="off">`,
        { footer: h`<button class="btn" data-x>Cancel</button><button class="btn danger" id="cgo">Delete everything</button>` });
      m.$('[data-x]').onclick = m.close;
      m.$('#cgo').onclick = async () => { try { const r = await App.post('/admin/clear-clinical-data', { confirm: m.$('#cdel').value }); m.close(); App.toast('All patient data cleared. Backup: ' + r.backup, 'ok'); App.refreshAlerts(); App.render(); } catch (e) { App.err(e); } };
    };

    const userForm = (u) => {
      const m = App.modal(u ? `Edit ${u.name}` : 'Add staff user', h`<form id="uf" class="form-grid"><div class="span2"><label>Full name</label><input name="name" value="${u ? u.name : ''}" required></div>
        <div><label>Username</label><input name="username" value="${u ? u.username : ''}" ${u ? 'disabled' : 'required'} autocapitalize="none"></div>
        <div><label>Role</label><select name="role">${['staff', 'doctor', 'admin'].map(r => h`<option ${u && u.role === r ? 'selected' : ''}>${r}</option>`)}</select></div>
        <div class="span2"><label>${u ? 'Reset password (optional)' : 'Temporary password'}</label><input name="password" type="text" autocomplete="off" ${u ? '' : 'required'} placeholder="min 8 chars, letters + numbers"></div>
        ${u ? h`<div class="full"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="active" style="width:auto;min-height:0" ${u.active ? 'checked' : ''} ${u.id === me.id ? 'disabled' : ''}> Account active</label></div>` : ''}
        <p class="full small muted">The user must set their own password at first sign-in.</p><div id="uerr" class="warn hidden full"></div><div class="full row"><button class="btn primary">${u ? 'Save' : 'Create user'}</button></div></form>`);
      m.$('#uf').onsubmit = async e => {
        e.preventDefault(); const d = App.formData(e.target);
        try {
          if (u) { const b = { name: d.name, role: d.role }; if (d.password) b.password = d.password; if (u.id !== me.id) b.active = d.active; await App.patch('/admin/users/' + u.id, b); }
          else await App.post('/admin/users', d);
          m.close(); App.toast('Saved', 'ok'); App.render();
        } catch (ex) { const b = m.$('#uerr'); b.textContent = ex.message; b.classList.remove('hidden'); }
      };
    };
    $('#uadd', el).onclick = () => userForm(null);
    $$('[data-uedit]', el).forEach(b => b.onclick = () => userForm(users.find(u => u.id === +b.dataset.uedit)));
  });
})();
