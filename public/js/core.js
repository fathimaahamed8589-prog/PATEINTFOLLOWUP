'use strict';
// Core helpers shared by every page: safe templating, API client, router, modal, toast, layout.
(function () {
  const App = (window.App = { state: { user: null, cfg: null, alerts: null }, routes: {}, charts: [] });

  // ---------- safe HTML templating (everything is escaped unless wrapped in raw()/h``) ----------
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
  const raw = s => new Raw(String(s));
  const part = v => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : esc(v));
  const h = (strings, ...vals) => new Raw(strings.reduce((o, s, i) => o + s + (i < vals.length ? part(vals[i]) : ''), ''));
  Object.assign(App, { esc, raw, h });
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  Object.assign(App, { $, $$ });
  App.html = (el, r) => { el.innerHTML = r instanceof Raw ? r.s : esc(r); };

  // ---------- formatting ----------
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  App.fmt = iso => { if (!iso) return '—'; const [y, m, d] = iso.slice(0, 10).split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };
  App.fmtShort = iso => { if (!iso) return '—'; const [, m, d] = iso.slice(0, 10).split('-'); return `${+d} ${MONTHS[+m - 1]}`; };
  App.dow = iso => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(iso + 'T00:00:00Z').getUTCDay()];
  App.addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
  App.today = () => App.state.cfg ? App.state.cfg.today : new Date().toISOString().slice(0, 10);
  App.inr = n => '₹' + Math.round(n || 0).toLocaleString('en-IN');
  App.ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
  App.rel = days => days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : days > 0 ? `in ${days} days` : `${-days} days overdue`;
  App.monthLabel = ym => { const [y, m] = ym.split('-'); return `${MONTHS[+m - 1]} ${y}`; };
  App.shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };

  // ---------- pills / colour coding (colour + text label, never colour alone) ----------
  App.fuStatusPill = st => {
    const map = { 'Pending': 'amber', 'Contacted – Planning to Visit': 'blue', 'Contacted – Appointment Confirmed': 'green', 'Contacted – Not Interested': 'grey',
      'Unable to Reach': 'violet', 'Follow-up Completed': 'green', 'Patient Did Not Return': 'red' };
    return h`<span class="pill ${map[st] || 'grey'}">${st}</span>`;
  };
  App.bucketPill = f => f.bucket === 'overdue' ? h`<span class="pill red">⚠ Overdue ${-f.days_to_visit}d</span>`
    : f.bucket === 'today' ? h`<span class="pill amber">● Due today</span>`
    : f.bucket === 'upcoming' ? h`<span class="pill blue">Due ${App.rel(f.days_to_visit)}</span>`
    : f.status === 'Follow-up Completed' ? h`<span class="pill green">✓ Completed</span>` : h`<span class="pill grey">Closed</span>`;
  App.treatPill = s => h`<span class="pill ${s === 'Ongoing' ? 'blue' : s === 'Completed' ? 'green' : 'red'}">${s}</span>`;

  // ---------- API ----------
  App.api = async (method, url, body) => {
    const opt = { method, headers: { 'X-Requested-With': 'clinic' }, credentials: 'same-origin' };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    let res;
    try { res = await fetch('/api' + url, opt); } catch (e) { throw new Error('No connection to the server. Please check your internet.'); }
    let data = null; try { data = await res.json(); } catch (_) { /* empty */ }
    if (res.status === 401 && !url.startsWith('/auth/login')) { App.state.user = null; App.showLogin && App.showLogin(); throw new Error('Session expired — please sign in again.'); }
    if (!res.ok) { const e = new Error((data && data.error) || 'Request failed'); e.status = res.status; e.data = data; throw e; }
    return data;
  };
  App.get = (u) => App.api('GET', u); App.post = (u, b) => App.api('POST', u, b || {}); App.put = (u, b) => App.api('PUT', u, b || {});
  App.patch = (u, b) => App.api('PATCH', u, b || {}); App.del = u => App.api('DELETE', u);
  App.qs = obj => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(obj)) if (v !== '' && v != null) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; };
  App.download = url => { const a = document.createElement('a'); a.href = '/api' + url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); };

  // ---------- toast & modal ----------
  App.toast = (msg, type = '') => {
    const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg;
    $('#toasts').appendChild(t); setTimeout(() => t.remove(), type === 'err' ? 6000 : 3200);
  };
  App.err = e => App.toast(e.message || String(e), 'err');
  App.modal = (title, body, opts = {}) => {
    const ov = document.createElement('div'); ov.className = 'overlay';
    ov.innerHTML = `<div class="modal ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true"><header><h2>${esc(title)}</h2><button class="x" aria-label="Close">×</button></header><div class="body"></div>${opts.footer ? '<footer></footer>' : ''}</div>`;
    const close = () => { ov.remove(); document.body.style.overflow = ''; if (opts.onClose) opts.onClose(); };
    $('.body', ov).innerHTML = body instanceof Raw ? body.s : body;
    if (opts.footer) $('footer', ov).innerHTML = opts.footer instanceof Raw ? opts.footer.s : opts.footer;
    $('.x', ov).onclick = close;
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    document.body.appendChild(ov); document.body.style.overflow = 'hidden';
    const first = $('input:not([type=hidden]):not([type=checkbox]), select, textarea', ov); if (first && !opts.noFocus && window.innerWidth > 760) first.focus();
    return { el: ov, close, $: s => $(s, ov) };
  };
  App.confirm = (msg, okLabel = 'Confirm', danger = false) => new Promise(res => {
    const m = App.modal('Please confirm', h`<p>${msg}</p>`, { footer: h`<button class="btn" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${okLabel}</button>`, noFocus: true });
    m.$('[data-no]').onclick = () => { m.close(); res(false); }; m.$('[data-yes]').onclick = () => { m.close(); res(true); };
  });

  App.formData = form => {
    const o = {}; for (const el of form.elements) {
      if (!el.name || el.disabled) continue;
      if (el.type === 'checkbox') o[el.name] = el.checked; else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; } else o[el.name] = el.value;
    }
    return o;
  };
  // segmented control helper: wires buttons[data-v] inside container, calls cb(value)
  App.seg = (root, cb) => {
    $$('button[data-v]', root).forEach(b => b.addEventListener('click', e => {
      e.preventDefault(); $$('button[data-v]', root).forEach(x => x.classList.toggle('on', x === b)); cb(b.dataset.v);
    }));
  };
  App.debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  App.can = p => !!(App.state.cfg && App.state.cfg.perms.includes(p));
  App.procOptions = (sel, withBlank) => h`${withBlank ? h`<option value="">${withBlank}</option>` : ''}${App.state.cfg.procedures.map(p => h`<option ${p.name === sel ? 'selected' : ''}>${p.name}</option>`)}`;

  // ---------- charts ----------
  const cssv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  App.palette = () => ({ cur: cssv('--brand') || '#0f766e', prev: '#94a3b8', blue: '#2563eb', amber: '#d97706', red: '#dc2626', green: '#16a34a', violet: '#7c3aed', ink: cssv('--muted'), grid: cssv('--line') });
  App.chart = (canvas, config) => {
    const c = App.palette();
    Chart.defaults.color = c.ink; Chart.defaults.borderColor = c.grid; Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    const ch = new Chart(canvas, config); App.charts.push(ch); return ch;
  };
  App.destroyCharts = () => { App.charts.forEach(c => { try { c.destroy(); } catch (_) { /* gone */ } }); App.charts = []; };

  // ---------- router ----------
  App.route = (name, fn) => { App.routes[name] = fn; };
  App.parseHash = () => {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, query = ''] = raw.split('?');
    const parts = path.split('/').filter(Boolean);
    return { name: parts[0] || 'home', arg: parts[1], q: Object.fromEntries(new URLSearchParams(query)) };
  };
  App.go = (hash) => { if (location.hash === hash) App.render(); else location.hash = hash; };
  App.render = async () => {
    if (!App.state.user || !App.state.cfg) return;
    const r = App.parseHash(); const fn = App.routes[r.name] || App.routes.home;
    const page = $('#page'); if (!page) return;
    App.destroyCharts();
    $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === (r.name === 'patient' || r.name === 'new-patient' ? 'patients' : r.name)));
    page.innerHTML = '<div class="empty">Loading…</div>';
    try { await fn(page, r); } catch (e) { page.innerHTML = `<div class="card"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p></div>`; }
    window.scrollTo(0, 0);
  };
  window.addEventListener('hashchange', () => { closeResults(); App.render(); });

  // ---------- alerts (reminders shown on every page) ----------
  App.alertBarHtml = () => {
    const a = App.state.alerts; if (!a) return h``;
    if (!a.count) return h`<div class="alert-bar ok" id="alertbar">✅ <b>All clear.</b> No overdue follow-ups or reminders right now.</div>`;
    return h`<div class="alert-bar" id="alertbar">🔔 <b>Reminders:</b>
      ${a.overdue.length ? h`<a class="pill red" href="#/followups?view=overdue">⚠ ${a.overdue.length} overdue</a>` : ''}
      ${a.due_today.length ? h`<a class="pill amber" href="#/followups?view=today">● ${a.due_today.length} due today</a>` : ''}
      ${a.reminders.length ? h`<a class="pill blue" href="#/followups?view=week">${a.reminders.length} coming up (7-day reminder)</a>` : ''}
      <span class="muted small">Review &amp; contact — nothing is sent automatically.</span>
      ${('Notification' in window && Notification.permission === 'default') ? h`<button class="btn sm" id="enable-notif">Enable device alerts</button>` : ''}
    </div>`;
  };
  App.refreshAlerts = async () => {
    try { App.state.alerts = await App.get('/notifications'); } catch (_) { return; }
    const bar = $('#alertbar'); if (bar) bar.outerHTML = App.alertBarHtml().s;
    wireAlertBtn();
    const n = App.state.alerts.overdue.length + App.state.alerts.due_today.length;
    $$('[data-badge="followups"]').forEach(b => { b.textContent = n; b.classList.toggle('hidden', !n); });
  };
  function wireAlertBtn() {
    const b = $('#enable-notif'); if (b) b.onclick = async () => { const p = await Notification.requestPermission(); if (p === 'granted') { App.toast('Device alerts enabled', 'ok'); App.maybeNotify(true); } App.refreshAlerts(); };
  }
  App.wireAlerts = wireAlertBtn;
  App.maybeNotify = force => {
    try {
      const a = App.state.alerts; if (!a || !a.count || !('Notification' in window) || Notification.permission !== 'granted') return;
      const key = 'lastNotify'; const t = App.today(); if (!force && localStorage.getItem(key) === t) return;
      localStorage.setItem(key, t);
      new Notification('Patient follow-ups', { body: `${a.overdue.length} overdue · ${a.due_today.length} due today · ${a.reminders.length} upcoming reminders`, icon: '/icon-192.png', tag: 'followups' });
    } catch (_) { /* notifications unavailable */ }
  };

  // ---------- global search ----------
  let resultsEl = null;
  function closeResults() { if (resultsEl) { resultsEl.remove(); resultsEl = null; } }
  App.initSearch = () => {
    const inp = $('#gsearch'); if (!inp) return;
    const run = App.debounce(async () => {
      const q = inp.value.trim(); if (q.length < 2) return closeResults();
      try {
        const rows = await App.get('/search' + App.qs({ q }));
        closeResults(); resultsEl = document.createElement('div'); resultsEl.className = 'results';
        resultsEl.innerHTML = rows.length ? rows.map(r => `<div class="row" data-id="${r.id}"><b>${esc(r.name)} <span class="muted small">${esc(r.pid)} · ${esc(r.mobile)}${r.age ? ' · ' + r.age + 'y' : ''}</span></b>
          <span class="small muted">${esc(r.procedures || 'No procedures yet')} · last visit ${esc(App.fmt(r.last_visit))}</span></div>`).join('')
          : `<div class="row"><span class="muted">No patient found for “${esc(q)}”. Try name, mobile, patient ID, procedure or date.</span></div>`;
        inp.parentElement.appendChild(resultsEl);
        resultsEl.addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) { inp.value = ''; closeResults(); App.go('#/patient/' + r.dataset.id); } });
      } catch (e) { /* ignore transient */ }
    });
    inp.addEventListener('input', run);
    inp.addEventListener('keydown', e => { if (e.key === 'Escape') closeResults(); if (e.key === 'Enter') { const f = $('.results [data-id]'); if (f) f.click(); } });
    document.addEventListener('click', e => { if (!e.target.closest('.search')) closeResults(); });
  };

  // ---------- app shell ----------
  const NAV = [
    ['home', '🏠', 'Today', null], ['register', '📝', 'Daily Register', 'visits'], ['followups', '📞', 'Follow-ups', 'followups'], ['calendar', '📅', 'Calendar', 'followups'],
    ['patients', '👥', 'Patients', 'patients'], ['procedures', '💉', 'Procedures', 'patients'], ['analytics', '📊', 'Analytics', 'analytics'], ['reports', '🧾', 'Reports', 'reports'], ['admin', '⚙️', 'Admin', 'admin'],
  ];
  App.showShell = () => {
    const { user, cfg } = App.state;
    const items = NAV.filter(n => !n[3] || App.can(n[3]));
    const side = items.map(([k, ic, label]) => `<a class="nav" data-nav="${k}" href="#/${k === 'home' ? '' : k}"><span>${ic}</span> ${label}${k === 'followups' ? '<span class="badge hidden" data-badge="followups"></span>' : ''}</a>`).join('');
    const mob = ['home', 'register', 'followups', 'patients', 'more'].map(k => {
      if (k === 'more') return `<a href="#" data-more><span class="ic">☰</span>More</a>`;
      const n = items.find(i => i[0] === k); if (!n) return '';
      return `<a data-nav="${k}" href="#/${k === 'home' ? '' : k}"><span class="ic">${n[1]}</span>${n[2].replace('Daily ', '')}${k === 'followups' ? '<span class="badge hidden" data-badge="followups"></span>' : ''}</a>`;
    }).join('');
    $('#root').innerHTML = `<div id="app"><aside class="side"><div class="brand"><div class="logo">✚</div><span>${esc(cfg.settings.clinic_name)}</span></div>${side}<div class="spacer"></div>
      ${cfg.login_required ? `<div class="small muted" style="padding:8px 12px">${esc(user.name)}<br>${esc(user.role)}</div><a class="nav" href="#" data-logout>🚪 Sign out</a>` : ''}</aside>
      <div class="main"><div class="top"><div class="search"><input id="gsearch" type="search" placeholder="Search name, mobile, ID, procedure, date…" autocomplete="off"></div>
      <button class="btn sm" data-more title="Menu">☰</button></div><div class="content"><div id="alertslot"></div><div id="page"></div></div></div><nav class="bottom">${mob}</nav></div>`;
    $$('[data-logout]').forEach(a => a.onclick = async e => { e.preventDefault(); await App.post('/auth/logout').catch(() => {}); location.hash = ''; location.reload(); });
    $$('[data-more]').forEach(a => a.onclick = e => {
      e.preventDefault();
      const m = App.modal('Menu', h`<div class="stack">${items.map(([k, ic, label]) => h`<a class="btn" style="width:100%;justify-content:flex-start" href="#/${k === 'home' ? '' : k}" data-close>${ic} ${label}</a>`)}
        ${cfg.login_required ? h`<a class="btn" style="width:100%;justify-content:flex-start" href="#" id="m-pw">🔑 Change password</a><a class="btn danger" style="width:100%;justify-content:flex-start" href="#" id="m-out">🚪 Sign out (${user.name})</a>` : ''}</div>`, { noFocus: true });
      m.el.addEventListener('click', ev => { if (ev.target.closest('[data-close]')) m.close(); });
      if (m.$('#m-out')) m.$('#m-out').onclick = async ev => { ev.preventDefault(); await App.post('/auth/logout').catch(() => {}); location.reload(); };
      if (m.$('#m-pw')) m.$('#m-pw').onclick = ev => { ev.preventDefault(); m.close(); App.changePasswordModal(); };
    });
    App.initSearch();
    App.refreshAlerts().then(() => { App.html($('#alertslot'), App.alertBarHtml()); wireAlertBtn(); App.maybeNotify(); });
    setInterval(() => { if (document.visibilityState === 'visible') App.refreshAlerts(); }, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && App.state.user) App.refreshAlerts(); });
  };
})();
