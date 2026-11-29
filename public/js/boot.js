'use strict';
// Sign-in, forced password change, app start-up and service-worker registration.
(function () {
  const { h, $, esc } = App;

  App.showLogin = () => {
    App.destroyCharts();
    App.html($('#root'), h`<div class="login"><form class="card stack" id="lf" autocomplete="on">
      <div class="brand" style="padding:0 0 6px"><div class="logo">✚</div><span>Patient Follow-up<br><span class="muted small">Secure clinic register</span></span></div>
      <div><label for="u">Username</label><input id="u" name="username" type="text" autocomplete="username" autocapitalize="none" required></div>
      <div><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" required></div>
      <div id="lerr" class="warn hidden"></div>
      <button class="btn primary" style="width:100%">Sign in</button>
      <p class="small muted">Confidential patient data. Access is logged. Sign out on shared devices.</p></form></div>`);
    $('#lf').onsubmit = async e => {
      e.preventDefault(); const f = App.formData(e.target);
      try { await App.post('/auth/login', f); await boot(); }
      catch (err) { const b = $('#lerr'); b.textContent = err.message; b.classList.remove('hidden'); }
    };
  };

  App.changePasswordModal = (forced) => {
    const m = App.modal(forced ? 'Set a new password to continue' : 'Change password', h`<form id="pwf" class="stack">
      ${forced ? h`<p class="muted">For security, please replace the temporary password. Use at least 8 characters with letters and numbers.</p>` : ''}
      <div><label>Current password</label><input name="current" type="password" autocomplete="current-password" required></div>
      <div><label>New password</label><input name="next" type="password" autocomplete="new-password" minlength="8" required></div>
      <div><label>Repeat new password</label><input name="again" type="password" autocomplete="new-password" required></div>
      <div id="pwerr" class="warn hidden"></div><button class="btn primary">Save password</button></form>`, { onClose: () => { if (forced && App.state.user && App.state.user.must_change_password) App.changePasswordModal(true); } });
    m.$('#pwf').onsubmit = async e => {
      e.preventDefault(); const f = App.formData(e.target); const b = m.$('#pwerr');
      if (f.next !== f.again) { b.textContent = 'The two new passwords do not match.'; b.classList.remove('hidden'); return; }
      try { await App.post('/auth/change-password', { current: f.current, next: f.next }); App.state.user.must_change_password = false; m.close(); App.toast('Password updated', 'ok'); if (forced) await boot(); }
      catch (err) { b.textContent = err.message; b.classList.remove('hidden'); }
    };
  };

  async function boot() {
    let me;
    try { me = (await App.get('/auth/me')).user; } catch (_) { me = null; }
    if (!me) return App.showLogin();
    App.state.user = me;
    if (me.must_change_password) {
      App.html($('#root'), h`<div class="login"><div class="card"><h2>Welcome, ${me.name}</h2><p class="muted">Please set your own password before using the register.</p></div></div>`);
      return App.changePasswordModal(true);
    }
    App.state.cfg = await App.get('/config');
    document.title = App.state.cfg.settings.clinic_name;
    App.showShell();
    if (!location.hash) location.hash = '#/';
    App.render();
  }

  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  boot();
})();
