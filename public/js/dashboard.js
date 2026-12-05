'use strict';
// Home dashboard + Daily Clinic Register (quick entry).
(function () {
  const { h, $, $$ } = App;

  const tile = (k, v, cls = '', href = '', sub = '') => {
    const inner = h`<div class="tile ${cls}"><div class="k">${k}</div><div class="v">${v}</div>${sub ? h`<div class="d muted">${sub}</div>` : ''}</div>`;
    return href ? h`<a href="${href}" style="color:inherit">${inner}</a>` : inner;
  };

  // ---------------- HOME ----------------
  App.route('home', async (el) => {
    const d = await App.get('/dashboard');
    const bkWarn = d.backup && d.backup.stale ? h`<div class="alert-bar" style="background:var(--amber-l);border-color:#e7b04a">💾 <b>Backup due.</b> ${d.backup.last ? 'Last backup was ' + d.backup.days + ' days ago.' : 'No backup has been downloaded yet.'} <a class="btn sm" href="#/admin">Download backup</a></div>` : '';
    const s = d.summary; const dateLabel = `${App.dow(d.today)}, ${App.fmt(d.today)}`;
    const urgent = [...d.overdue, ...d.due_today];
    App.html(el, h`${bkWarn}<div class="page-head"><div><h1>Today — ${dateLabel}</h1><div class="sub">Hello ${App.state.user.name}. Here is what needs attention.</div></div>
      <div class="row"><a class="btn primary" href="#/register">📝 Enter today's patients</a><a class="btn" href="#/new-patient">＋ Register patient</a></div></div>
      <div class="grid g6" style="margin-bottom:12px">
        ${tile('Patients today', s.total_patients, 'teal', '#/register')}
        ${tile('Revenue today', App.inr(s.revenue), 'green', '#/register', `Cash ${App.inr(s.by_mode.Cash)} · UPI ${App.inr(s.by_mode.UPI)} · Card ${App.inr(s.by_mode.Card)}`)}
        ${tile('New registrations', s.new_patients, '', '#/register')}
        ${tile('Procedures today', s.procedures, '', '#/register')}
        ${tile('Follow-ups due today', d.counts.due_today, d.counts.due_today ? 'amber' : '', '#/followups?view=today')}
        ${tile('Overdue follow-ups', d.counts.overdue, d.counts.overdue ? 'red' : '', '#/followups?view=overdue')}
      </div>
      <div class="grid g3" style="margin-bottom:14px">
        ${tile('Due in next 7 days', d.counts.next7, '', '#/followups?view=week')}
        ${tile('Expected to return today', d.counts.expected_today, '', '#/followups?view=today', 'scheduled today or promised by the patient')}
        ${tile('Consultation only today', s.consultation_only, '', '#/register')}
      </div>
      <div class="cols"><div class="stack">
        <div class="card"><h2>🔴 Needs a call now <a class="small" href="#/followups?view=overdue">View all →</a></h2>
          ${urgent.length ? urgent.slice(0, 8).map(f => App.fuCard(f)) : h`<div class="empty">No overdue or due-today follow-ups. 🎉</div>`}
          ${urgent.length > 8 ? h`<p class="small muted">+ ${urgent.length - 8} more…</p>` : ''}</div>
        <div class="card"><h2>🔵 Coming up in the next 7 days <a class="small" href="#/calendar">Calendar →</a></h2>
          ${d.next7.length ? d.next7.slice(0, 10).map(f => App.fuCard(f)) : h`<div class="empty">No follow-ups in the next 7 days.</div>`}</div>
      </div><div class="stack">
        <div class="card"><h2>Today's visits <a class="small" href="#/register">Open register →</a></h2>
          ${d.visits.length ? h`<div class="tbl-wrap"><table><tbody>${d.visits.map(v => h`<tr><td><a href="#/patient/${v.patient_id}"><b>${v.patient_name}</b></a><div class="small muted">${v.procedure ? v.procedure + (v.session_no ? ' · #' + v.session_no : '') : v.visit_type === 'followup' ? 'Follow-up visit' : 'Consultation'}</div></td>
            <td class="num">${App.inr(v.amount)}<div class="small muted">${v.payment_mode || ''}</div></td></tr>`)}</tbody></table></div>` : h`<div class="empty">No visits recorded yet today.</div>`}</div>
        ${d.expected_today.length ? h`<div class="card"><h2>Expected back today</h2>${d.expected_today.slice(0, 6).map(f => h`<div class="row between" style="padding:6px 0;border-bottom:1px solid var(--line)"><a href="#/patient/${f.patient_id}"><b>${f.patient_name}</b></a><span class="small muted">${f.procedure || ''}</span></div>`)}</div>` : ''}
      </div></div>`);
  });

  // ---------------- DAILY REGISTER ----------------
  App.route('register', async (el, r) => {
    const st = { date: App.today(), mode: 'existing', type: 'procedure', patient: null, treatments: [], course: '', mode_pay: '' };
    App.html(el, h`<div class="page-head"><div><h1>Daily Clinic Register</h1><div class="sub">Enter each patient in under a minute.</div></div>
      <div class="row"><label style="margin:0">Date</label><input type="date" id="rdate" value="${st.date}" style="width:auto"></div></div>
      <div id="rsum" style="margin-bottom:14px"></div>
      <div class="card" id="entry"><h2>➕ Enter patient visit</h2><form id="vf" class="stack" autocomplete="off">
        <div class="row"><div class="seg" id="pm"><button type="button" class="on" data-v="existing">Existing patient</button><button type="button" data-v="new">New patient</button></div></div>
        <div id="ex-box"><label>Search by name, mobile number or patient ID</label><input type="search" id="psearch" placeholder="Start typing…" inputmode="search"><div id="plist"></div><div id="psel"></div></div>
        <div id="new-box" class="hidden"><div class="form-grid">
          <div class="span2"><label>Patient name *</label><input type="text" name="np_name" maxlength="120"></div>
          <div><label>Age</label><input type="number" name="np_age" min="0" max="120" inputmode="numeric"></div>
          <div><label>Gender</label><select name="np_gender"><option value="">—</option><option>Female</option><option>Male</option><option>Other</option></select></div>
          <div><label>Mobile number *</label><input type="tel" name="np_mobile" inputmode="tel" maxlength="14"></div>
          <div class="span2"><label>Diagnosis / skin or hair condition</label><input type="text" name="np_dx" maxlength="300" list="dxlist"></div>
          <div class="full"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="np_consent" style="width:auto;min-height:0"> Patient consents to storage of their data and to being contacted about follow-ups</label></div></div>
          <div id="dupwarn"></div></div>
        <div><label>What happened today?</label><div class="seg" id="tp"><button type="button" class="on" data-v="procedure">Procedure performed</button><button type="button" data-v="consultation">Consultation only</button><button type="button" data-v="followup">Follow-up visit</button></div></div>
        <div id="proc-box" class="form-grid">
          <div class="span2" id="course-wrap"><label>Treatment course</label><select name="course" id="course"><option value="">Start a new course</option></select></div>
          <div class="span2" id="proc-wrap"><label>Procedure performed today *</label><select name="procedure" id="proc">${App.procOptions('', 'Select procedure…')}<option value="__other">Other (type name)…</option></select></div>
          <div class="span2 hidden" id="other-wrap"><label>Procedure name</label><input type="text" name="other_proc" maxlength="80"></div>
          <div><label>Session number</label><input type="number" name="session_no" min="1" inputmode="numeric" placeholder="auto"></div>
          <div id="planned-wrap"><label>Total sessions planned</label><input type="number" name="planned_sessions" min="1" value="1" inputmode="numeric"></div>
          <div id="pkg-wrap"><label>Package amount (optional)</label><input type="number" name="package_amount" min="0" inputmode="numeric" placeholder="₹"></div>
          <div class="full small muted" id="course-info"></div></div>
        <div class="form-grid">
          <div><label>Amount collected today (₹)</label><input type="number" name="amount" min="0" value="0" inputmode="numeric"></div>
          <div><label>Payment mode</label><div class="seg" id="paymode"><button type="button" data-v="Cash">Cash</button><button type="button" data-v="UPI">UPI</button><button type="button" data-v="Card">Card</button></div></div>
          <div><label>Next recommended visit</label><input type="date" name="next_visit_date" id="nextv"></div>
          <div class="full"><div class="chips" id="nextchips"></div><div class="small muted" id="remind-hint" style="margin-top:6px"></div></div>
          <div class="full"><label>Remarks</label><input type="text" name="remarks" maxlength="1000"></div></div>
        <div id="verr" class="warn hidden"></div>
        <div class="row"><button class="btn primary" id="vsave">✔ Save visit</button><button type="reset" class="btn" id="vreset">Clear</button></div></form></div>
      <div class="card" style="margin-top:14px"><h2>Patients seen on <span id="rdl"></span></h2><div id="rtable"></div></div>
      <datalist id="dxlist">${['Acne vulgaris', 'Acne scars', 'Androgenetic alopecia', 'Hair thinning', 'Melasma', 'Pigmentation', 'Viral warts', 'Skin tags', 'Nevus', 'Hypertrophic scar', 'Unwanted hair', 'Dull skin'].map(x => h`<option value="${x}">`)}</datalist>`);

    const f = $('#vf', el);
    const reminderDays = +App.state.cfg.settings.reminder_days || 7;

    // ---- register table & summary
    const loadReg = async () => {
      const d = await App.get('/register' + App.qs({ date: st.date })); const s = d.summary;
      App.html($('#rsum', el), h`<div class="grid g6">${tile('Patients visited', s.total_patients, 'teal')}${tile('New patients', s.new_patients)}${tile('Follow-up patients', s.followup_patients)}
        ${tile('Underwent procedures', s.procedure_patients)}${tile('Consultation only', s.consultation_only)}${tile('Revenue collected', App.inr(s.revenue), 'green', '', `Cash ${App.inr(s.by_mode.Cash)} · UPI ${App.inr(s.by_mode.UPI)} · Card ${App.inr(s.by_mode.Card)}`)}</div>`);
      $('#rdl', el).textContent = st.date === App.today() ? 'today' : App.fmt(st.date);
      App.html($('#rtable', el), d.visits.length ? h`<div class="tbl-wrap"><table><thead><tr><th>#</th><th>Patient</th><th>Visit</th><th>Procedure</th><th class="num">Amount</th><th>Next visit</th><th>Remarks</th><th></th></tr></thead><tbody>
        ${d.visits.slice().reverse().map((v, i) => h`<tr><td>${i + 1}</td><td><a href="#/patient/${v.patient_id}"><b>${v.patient_name}</b></a><div class="small muted">${v.pid} · ${v.age ? v.age + 'y · ' : ''}${v.mobile}</div></td>
          <td><span class="pill ${v.is_new ? 'violet' : 'grey'}">${v.is_new ? 'New' : 'Existing'}</span><div class="small muted">${v.visit_type === 'procedure' ? 'Procedure' : v.visit_type === 'followup' ? 'Follow-up' : 'Consultation'}</div></td>
          <td>${v.procedure || '—'}${v.session_no ? h`<div class="small muted">${App.ordinal(v.session_no)} session</div>` : ''}</td><td class="num">${App.inr(v.amount)}<div class="small muted">${v.payment_mode || ''}</div></td>
          <td class="nowrap">${v.next_visit_date ? App.fmt(v.next_visit_date) : '—'}</td><td class="small">${v.remarks || ''}</td>
          <td>${App.can('delete') ? h`<button class="btn sm danger" data-del="${v.id}" title="Delete entry">✕</button>` : ''}</td></tr>`)}</tbody></table></div>` : h`<div class="empty">No patients recorded for this date yet.</div>`);
      $$('[data-del]', el).forEach(b => b.onclick = async () => {
        if (!await App.confirm('Delete this visit entry? Its payment and any follow-up it created will be removed.', 'Delete', true)) return;
        try { await App.del('/visits/' + b.dataset.del); App.toast('Entry deleted', 'ok'); loadReg(); App.refreshAlerts(); } catch (e) { App.err(e); }
      });
    };
    $('#rdate', el).onchange = e => { st.date = e.target.value || App.today(); loadReg(); updateHint(); };

    // ---- patient picker
    const pick = async p => {
      st.patient = p; $('#plist', el).innerHTML = ''; $('#psearch', el).value = '';
      st.treatments = await App.get(`/patients/${p.id}/treatments`);
      renderSel(); fillCourses();
    };
    const renderSel = () => {
      const p = st.patient;
      App.html($('#psel', el), p ? h`<div class="sel-patient" style="margin-top:8px"><div><b>${p.name}</b> <span class="muted small">${p.pid} · ${p.age ? p.age + 'y · ' : ''}${p.mobile}</span></div><button type="button" class="btn sm" id="pclear">Change</button></div>` : '');
      if (p) $('#pclear', el).onclick = () => { st.patient = null; st.treatments = []; renderSel(); fillCourses(); $('#psearch', el).focus(); };
      $('#psearch', el).classList.toggle('hidden', !!p); $('label', $('#ex-box', el)).classList.toggle('hidden', !!p);
    };
    const doSearch = App.debounce(async () => {
      const q = $('#psearch', el).value.trim(); const box = $('#plist', el);
      if (q.length < 2) { box.innerHTML = ''; return; }
      const rows = await App.get('/patients' + App.qs({ q, limit: 8 }));
      App.html(box, h`<div class="picker-list">${rows.length ? rows.map(p => h`<div data-p="${p.id}"><b>${p.name}</b> <span class="muted small">${p.pid} · ${p.mobile}${p.age ? ' · ' + p.age + 'y' : ''}</span><div class="small muted">${p.ongoing ? p.ongoing + ' ongoing course(s) · ' : ''}last visit ${App.fmt(p.last_visit)}</div></div>`)
        : h`<div class="muted">No patient found — switch to “New patient” to register.</div>`}</div>`);
      $$('[data-p]', box).forEach(d => d.onclick = () => pick(rows.find(r => r.id === +d.dataset.p)));
    });
    $('#psearch', el).oninput = doSearch;
    App.seg($('#pm', el), v => {
      st.mode = v; $('#ex-box', el).classList.toggle('hidden', v !== 'existing'); $('#new-box', el).classList.toggle('hidden', v !== 'new');
      if (v === 'new') { st.patient = null; st.treatments = []; renderSel(); fillCourses(); }
    });
    // duplicate-mobile warning when registering a "new" patient
    f.np_mobile.addEventListener('input', App.debounce(async () => {
      const v = f.np_mobile.value.replace(/\D/g, ''); const box = $('#dupwarn', el);
      if (v.length < 10) { box.innerHTML = ''; return; }
      const rows = await App.get('/patients' + App.qs({ q: v, limit: 3 }));
      App.html(box, rows.length ? h`<div class="warn">This mobile number already belongs to: ${rows.map(p => h`<b>${p.name}</b> (${p.pid}) <button type="button" class="btn sm" data-use="${p.id}">Use this patient</button> `)}</div>` : '');
      $$('[data-use]', box).forEach(b => b.onclick = () => { $('#pm [data-v=existing]', el).click(); pick(rows.find(r => r.id === +b.dataset.use)); });
    }));

    // ---- treatment type & course
    App.seg($('#tp', el), v => { st.type = v; syncType(); });
    const syncType = () => {
      const proc = st.type === 'procedure';
      $('#proc-box', el).classList.toggle('hidden', !proc && !st.treatments.some(t => t.status === 'Ongoing'));
      $('#proc-wrap', el).classList.toggle('hidden', !proc || !!st.course); $('#other-wrap', el).classList.toggle('hidden', !proc || !!st.course || $('#proc', el).value !== '__other');
      $('#course-wrap', el).classList.toggle('hidden', !st.treatments.some(t => t.status === 'Ongoing'));
      $('[name=session_no]', f).parentElement.classList.toggle('hidden', !proc);
      $('#planned-wrap', el).classList.toggle('hidden', !proc || !!st.course); $('#pkg-wrap', el).classList.toggle('hidden', !proc || !!st.course);
      if (!proc) $('#course option[value=""]', el).textContent = 'Not linked to a course'; else $('#course option[value=""]', el).textContent = 'Start a new course';
      showInfo();
    };
    const fillCourses = () => {
      const sel = $('#course', el); const ongoing = st.treatments.filter(t => t.status === 'Ongoing'); st.course = '';
      App.html(sel, h`<option value="">${st.type === 'procedure' ? 'Start a new course' : 'Not linked to a course'}</option>${ongoing.map(t => h`<option value="${t.id}">Continue: ${t.procedure} — ${t.completed_sessions}/${t.planned_sessions} done${t.balance ? ' · balance ' + App.inr(t.balance) : ''}</option>`)}`);
      if (ongoing.length && st.type === 'procedure') { sel.value = String(ongoing[0].id); st.course = sel.value; }
      f.session_no.value = ''; syncType(); courseChanged();
    };
    const courseChanged = () => { st.course = $('#course', el).value; syncType(); };
    $('#course', el).onchange = courseChanged;
    $('#proc', el).onchange = () => { st.course = $('#course', el).value; syncType(); };
    const showInfo = () => {
      const t = st.treatments.find(x => String(x.id) === String(st.course)); const info = $('#course-info', el);
      if (t) { f.session_no.placeholder = String(t.completed_sessions + 1) + ' (auto)'; info.textContent = `${t.procedure}: ${t.completed_sessions} of ${t.planned_sessions} sessions done · paid ${App.inr(t.paid)}${t.package_amount ? ' of ' + App.inr(t.package_amount) + ' (balance ' + App.inr(t.balance) + ')' : ''}.`; }
      else { f.session_no.placeholder = 'auto'; info.textContent = ''; }
    };
    $('#paymode', el).addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { st.mode_pay = b.dataset.v; $$('#paymode button', el).forEach(x => x.classList.toggle('on', x === b)); } });

    // ---- next visit quick chips + reminder preview
    const chips = [['1 week', 7], ['2 weeks', 14], ['3 weeks', 21], ['1 month', 30], ['6 weeks', 42], ['2 months', 60], ['3 months', 90]];
    App.html($('#nextchips', el), h`${chips.map(([l, n]) => h`<span class="chip" data-n="${n}">+ ${l}</span>`)}<span class="chip" data-n="0">No next visit</span>`);
    function updateHint() {
      const v = $('#nextv', el).value; const hint = $('#remind-hint', el);
      hint.textContent = v ? `🔔 A follow-up will be created for ${App.fmt(v)} with a reminder on ${App.fmt(App.addDays(v, -reminderDays))} (${reminderDays} days before).` : 'No next visit set — no follow-up reminder will be created.';
    }
    $('#nextchips', el).addEventListener('click', e => {
      const c = e.target.closest('[data-n]'); if (!c) return; const n = +c.dataset.n;
      $('#nextv', el).value = n ? App.addDays(st.date, n) : ''; $$('#nextchips .chip', el).forEach(x => x.classList.toggle('on', x === c)); updateHint();
    });
    $('#nextv', el).onchange = updateHint; updateHint();

    f.addEventListener('reset', () => setTimeout(() => { st.patient = null; st.treatments = []; st.mode_pay = ''; $$('#paymode button,#nextchips .chip', el).forEach(x => x.classList.remove('on')); renderSel(); fillCourses(); updateHint(); $('#verr', el).classList.add('hidden'); }));

    // ---- submit
    f.onsubmit = async e => {
      e.preventDefault(); const d = App.formData(f); const err = $('#verr', el); err.classList.add('hidden');
      const body = { visit_date: st.date, visit_type: st.type, amount: +d.amount || 0, payment_mode: st.mode_pay || null, next_visit_date: d.next_visit_date || null, remarks: d.remarks };
      if (st.mode === 'existing') { if (!st.patient) return showErr('Please select a patient (or switch to “New patient”).'); body.patient_id = st.patient.id; }
      else {
        if (!d.np_name.trim() || !d.np_mobile.trim()) return showErr('Enter the new patient’s name and mobile number.');
        body.new_patient = { name: d.np_name, age: d.np_age, gender: d.np_gender, mobile: d.np_mobile, diagnosis: d.np_dx, consent: d.np_consent };
      }
      if (st.type === 'procedure') {
        if (st.course) body.treatment_id = +st.course;
        else { const name = d.procedure === '__other' ? d.other_proc.trim() : d.procedure; if (!name) return showErr('Select the procedure performed today.'); body.procedure = name; body.planned_sessions = +d.planned_sessions || 1; body.package_amount = +d.package_amount || 0; body.diagnosis = st.mode === 'new' ? d.np_dx : ''; }
        if (d.session_no) body.session_no = +d.session_no;
      } else if (st.course) body.treatment_id = +st.course;
      if (body.amount > 0 && !body.payment_mode) return showErr('Choose a payment mode (Cash / UPI / Card).');
      const btn = $('#vsave', el); btn.disabled = true;
      try {
        const r = await App.post('/visits', body);
        App.toast(r.followup_id ? 'Saved ✔ Follow-up reminder scheduled.' : 'Saved ✔', 'ok');
        f.reset(); await loadReg(); App.refreshAlerts();
      } catch (ex) { showErr(ex.message); } finally { btn.disabled = false; }
      function showErr(m) { err.textContent = m; err.classList.remove('hidden'); err.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    };

    // allow deep-link: #/register?patient=ID&type=procedure
    renderSel(); fillCourses();
    if (r.q.patient) { try { const p = (await App.get('/patients/' + r.q.patient)).patient; await pick(p); if (r.q.type) $(`#tp [data-v=${r.q.type}]`, el).click(); } catch (_) { /* ignore */ } }
    await loadReg();
  });
})();
