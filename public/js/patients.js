'use strict';
// Patients: list, full registration, profile with complete history, procedure tracking.
(function () {
  const { h, $, $$ } = App;

  // ---------------- patient list ----------------
  App.route('patients', async (el) => {
    App.html(el, h`<div class="page-head"><div><h1>Patients</h1><div class="sub">Master database — search by name, mobile number or patient ID.</div></div><a class="btn primary" href="#/new-patient">＋ Register new patient</a></div>
      <div class="card"><input type="search" id="pq" placeholder="Search name, mobile or patient ID…" style="margin-bottom:12px"><div id="plist"></div></div>`);
    const load = async () => {
      const rows = await App.get('/patients' + App.qs({ q: $('#pq', el).value.trim(), limit: 100 }));
      App.html($('#plist', el), rows.length ? h`<div class="tbl-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Age / Sex</th><th>Mobile</th><th>Ongoing courses</th><th>Last visit</th></tr></thead><tbody>
        ${rows.map(p => h`<tr class="clickable" data-id="${p.id}"><td class="nowrap">${p.pid}</td><td><b>${p.name}</b></td><td>${p.age ?? '—'} ${p.gender ? '/ ' + p.gender[0] : ''}</td><td>${p.mobile}</td>
        <td>${p.ongoing ? h`<span class="pill blue">${p.ongoing} ongoing</span>` : '—'}</td><td class="nowrap">${App.fmt(p.last_visit)}</td></tr>`)}</tbody></table></div>` : h`<div class="empty">No patients found.</div>`);
      $$('tr[data-id]', el).forEach(tr => tr.onclick = () => App.go('#/patient/' + tr.dataset.id));
    };
    $('#pq', el).oninput = App.debounce(load); await load();
  });

  // ---------------- registration ----------------
  App.route('new-patient', async (el) => {
    const t = App.today(); const rd = +App.state.cfg.settings.reminder_days || 7;
    App.html(el, h`<div class="page-head"><div><h1>Register New Patient</h1><div class="sub">Creates the patient profile and (optionally) the first procedure record. Later procedures are added from the Daily Register.</div></div></div>
      <form id="rf" class="card stack" autocomplete="off"><h2>Patient details</h2>
        <div class="form-grid"><div class="span2"><label>1. Patient name *</label><input type="text" name="name" required maxlength="120"></div>
          <div><label>2. Age</label><input type="number" name="age" min="0" max="120" inputmode="numeric"></div>
          <div><label>3. Gender</label><select name="gender"><option value="">—</option><option>Female</option><option>Male</option><option>Other</option></select></div>
          <div><label>4. Mobile number *</label><input type="tel" name="mobile" required inputmode="tel" maxlength="14"></div>
          <div><label>5. Date of first visit</label><input type="date" name="first_visit_date" value="${t}"></div>
          <div class="span2"><label>6. Diagnosis / skin or hair condition</label><input type="text" name="diagnosis" maxlength="300" list="dx2"></div></div>
        <h2 style="margin-top:8px">Procedure (leave blank for consultation only)</h2>
        <div class="form-grid"><div class="span2"><label>7. Procedure performed</label><select name="procedure" id="rproc">${App.procOptions('', 'None / consultation only')}<option value="__other">Other (type name)…</option></select></div>
          <div class="span2 hidden" id="rother"><label>Procedure name</label><input type="text" name="other_proc" maxlength="80"></div>
          <div><label>8. Date of procedure</label><input type="date" name="procedure_date" value="${t}"></div>
          <div><label>9. Total planned sessions</label><input type="number" name="planned_sessions" min="1" value="1" inputmode="numeric"></div>
          <div><label>10. Sessions completed</label><input type="number" name="sessions_completed" min="0" value="1" inputmode="numeric"></div>
          <div><label>11. Amount collected (₹)</label><input type="number" name="amount_collected" min="0" value="0" inputmode="numeric"></div>
          <div><label>12. Total package amount (₹)</label><input type="number" name="package_amount" min="0" value="0" inputmode="numeric"></div>
          <div><label>13. Balance amount (₹)</label><input type="text" id="rbal" readonly value="0"></div>
          <div><label>Payment mode</label><select name="payment_mode"><option>Cash</option><option>UPI</option><option>Card</option></select></div>
          <div><label>14. Next follow-up date</label><input type="date" name="next_visit_date" id="rnext"></div>
          <div class="full"><div class="chips" id="rchips">${[['1 week', 7], ['2 weeks', 14], ['1 month', 30], ['6 weeks', 42], ['2 months', 60], ['3 months', 90]].map(([l, n]) => h`<span class="chip" data-n="${n}">+ ${l}</span>`)}</div>
            <div class="small muted" id="rhint" style="margin-top:6px"></div></div>
          <div class="full"><label>15. Additional notes</label><textarea name="notes" maxlength="2000"></textarea></div></div>
        <label style="display:flex;gap:8px;align-items:flex-start;font-weight:500;color:var(--ink)"><input type="checkbox" name="consent" style="width:auto;min-height:0;margin-top:4px"> Patient has been informed and consents to their personal and health data being recorded for treatment, follow-up and billing, and to being contacted about follow-ups (DPDP Act, 2023).</label>
        <div id="rerr" class="warn hidden"></div>
        <div class="row"><button class="btn primary">✔ Register patient</button><a class="btn" href="#/patients">Cancel</a></div></form>
      <datalist id="dx2">${['Acne vulgaris', 'Acne scars', 'Androgenetic alopecia', 'Hair thinning', 'Melasma', 'Pigmentation', 'Viral warts', 'Skin tags', 'Nevus', 'Hypertrophic scar', 'Unwanted hair', 'Dull skin'].map(x => h`<option value="${x}">`)}</datalist>`);
    const f = $('#rf', el);
    const bal = () => { const b = Math.max(0, (+f.package_amount.value || 0) - (+f.amount_collected.value || 0)); $('#rbal', el).value = b ? App.inr(b) : '₹0'; };
    f.package_amount.oninput = bal; f.amount_collected.oninput = bal;
    $('#rproc', el).onchange = e => $('#rother', el).classList.toggle('hidden', e.target.value !== '__other');
    const hint = () => { const v = f.next_visit_date.value; $('#rhint', el).textContent = v ? `🔔 Reminder will be set for ${App.fmt(App.addDays(v, -rd))} (${rd} days before).` : 'No follow-up date — no reminder will be created.'; };
    $('#rchips', el).addEventListener('click', e => { const c = e.target.closest('[data-n]'); if (!c) return; f.next_visit_date.value = App.addDays(f.procedure_date.value || f.first_visit_date.value || t, +c.dataset.n); $$('#rchips .chip', el).forEach(x => x.classList.toggle('on', x === c)); hint(); });
    f.next_visit_date.onchange = hint; hint();
    f.first_visit_date.onchange = () => { if (f.procedure_date.value < f.first_visit_date.value) f.procedure_date.value = f.first_visit_date.value; };
    const submit = async (force) => {
      const d = App.formData(f); const err = $('#rerr', el); err.classList.add('hidden');
      const body = { ...d, force: !!force };
      if (d.procedure === '__other') body.procedure = d.other_proc.trim();
      if (!body.procedure) { delete body.procedure; }
      try {
        const p = await App.post('/patients', body);
        App.toast(`Registered ${p.pid}`, 'ok'); App.refreshAlerts(); App.go('#/patient/' + p.id);
      } catch (ex) {
        if (ex.status === 409 && ex.data && ex.data.duplicates) {
          const m = App.modal('Mobile number already registered', h`<p>This number belongs to an existing patient. Avoid duplicate records — open the existing profile instead.</p>
            ${ex.data.duplicates.map(p => h`<div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line)"><span><b>${p.name}</b> <span class="muted small">${p.pid}${p.age ? ' · ' + p.age + 'y' : ''}</span></span><a class="btn sm primary" href="#/patient/${p.id}" data-close>Open</a></div>`)}
            <p class="small muted" style="margin-top:12px">A family member sharing the same phone is a valid reason to register anyway.</p>`, { footer: h`<button class="btn" data-close>Cancel</button><button class="btn" id="force">Register anyway (different person)</button>`, noFocus: true });
          m.el.addEventListener('click', e => { if (e.target.closest('[data-close]')) m.close(); });
          m.$('#force').onclick = () => { m.close(); submit(true); };
        } else { err.textContent = ex.message; err.classList.remove('hidden'); err.scrollIntoView({ block: 'center' }); }
      }
    };
    f.onsubmit = e => { e.preventDefault(); submit(false); };
  });

  // ---------------- patient profile ----------------
  App.route('patient', async (el, r) => {
    const id = +r.arg; const d = await App.get('/patients/' + id); const p = d.patient;
    const ongoing = d.treatments.filter(t => t.status === 'Ongoing');
    App.html(el, h`<div class="page-head"><div><h1>${p.name} <span class="muted" style="font-size:1rem;font-weight:500">${p.pid}</span></h1>
        <div class="sub">${p.age ? p.age + ' years' : 'Age not recorded'}${p.gender ? ' · ' + p.gender : ''} · <a href="tel:${p.mobile}">${p.mobile}</a> · first visit ${App.fmt(p.first_visit_date)}</div></div>
      <div class="row"><a class="btn primary" href="#/register?patient=${p.id}&type=procedure">➕ Add visit / procedure</a><button class="btn" id="pedit">✎ Edit</button>
        ${App.can('reports') ? h`<button class="btn" id="px1">⬇ Excel</button><button class="btn" id="px2">⬇ PDF</button>` : ''}${App.can('admin') ? h`<button class="btn danger" id="pdel">Delete</button>` : ''}</div></div>
      <div class="grid g4" style="margin-bottom:14px"><div class="tile"><div class="k">Total visits</div><div class="v">${d.totals.visits}</div></div><div class="tile green"><div class="k">Total paid</div><div class="v">${App.inr(d.totals.paid)}</div></div>
        <div class="tile ${d.totals.outstanding ? 'amber' : ''}"><div class="k">Outstanding balance</div><div class="v">${App.inr(d.totals.outstanding)}</div></div><div class="tile"><div class="k">Ongoing courses</div><div class="v">${ongoing.length}</div></div></div>
      <div class="card"><div class="small"><b>Diagnosis:</b> ${p.diagnosis || '—'}<br><b>Notes:</b> ${p.notes || '—'}<br><b>Consent:</b> ${p.consent ? h`<span class="pill green">Given ${App.fmt(p.consent_date)}</span>` : h`<span class="pill amber">Not recorded</span>`}</div></div>
      <div class="card"><h2>📅 Upcoming appointments</h2>${d.upcoming.length ? d.upcoming.map(f => App.fuCard(f, { noProfile: true })) : h`<div class="empty">No upcoming follow-ups scheduled.</div>`}
        ${d.followups.filter(f => f.open && f.scheduled_date < App.today()).map(f => App.fuCard(f, { noProfile: true }))}</div>
      <div class="card"><h2>💉 Procedures & treatment courses</h2>${d.treatments.length ? d.treatments.map(t => h`<div class="fu ${t.status === 'Ongoing' ? 'upcoming' : t.status === 'Completed' ? 'done' : 'overdue'}" style="margin-bottom:10px">
          <div class="head"><div><b>${t.procedure}</b> ${App.treatPill(t.status)}<div class="small muted">Started ${App.fmt(t.start_date)}${t.diagnosis ? ' · ' + t.diagnosis : ''}</div></div><button class="btn sm" data-tedit="${t.id}">Edit course</button></div>
          <div class="row between small"><span>Sessions: <b>${t.completed_sessions} / ${t.planned_sessions}</b></span><span>Paid <b>${App.inr(t.paid)}</b>${t.package_amount ? h` of ${App.inr(t.package_amount)} · balance <b>${App.inr(t.balance)}</b>` : ''}</span></div>
          <div class="progress"><i style="width:${Math.min(100, Math.round(t.completed_sessions / Math.max(1, t.planned_sessions) * 100))}%"></i></div></div>`) : h`<div class="empty">No procedures recorded.</div>`}</div>
      <div class="card"><h2>🗂 Visit & session-wise history</h2>${d.visits.length ? h`<div class="tbl-wrap"><table><thead><tr><th>Date</th><th>Visit</th><th>Procedure</th><th>Session</th><th class="num">Paid</th><th>Next visit</th><th>Remarks</th></tr></thead><tbody>
        ${d.visits.map(v => h`<tr><td class="nowrap">${App.fmt(v.visit_date)}</td><td>${v.visit_type === 'procedure' ? 'Procedure' : v.visit_type === 'followup' ? 'Follow-up' : 'Consultation'}${v.is_new ? h` <span class="pill violet">New</span>` : ''}</td><td>${v.procedure || '—'}</td>
          <td>${v.session_no ? App.ordinal(v.session_no) : '—'}</td><td class="num">${App.inr(v.amount)}</td><td class="nowrap">${App.fmt(v.next_visit_date)}</td><td class="small">${v.remarks || ''}</td></tr>`)}</tbody></table></div>` : h`<div class="empty">No visits.</div>`}</div>
      <div class="card"><h2>💳 Payments made</h2>${d.visits.some(v => v.amount > 0) ? h`<div class="tbl-wrap"><table><thead><tr><th>Date</th><th>For</th><th>Mode</th><th class="num">Amount</th></tr></thead><tbody>
        ${d.visits.filter(v => v.amount > 0).map(v => h`<tr><td>${App.fmt(v.visit_date)}</td><td>${v.procedure ? v.procedure + (v.session_no ? ' · session ' + v.session_no : '') : 'Consultation'}</td><td>${v.payment_mode || ''}</td><td class="num">${App.inr(v.amount)}</td></tr>`)}</tbody>
        <tfoot><tr><td colspan="3">Total paid</td><td class="num">${App.inr(d.totals.paid)}</td></tr></tfoot></table></div>` : h`<div class="empty">No payments recorded.</div>`}</div>
      <div class="card"><h2>📞 Follow-up contacts</h2>${d.contacts.length ? h`<div class="tl">${d.contacts.map(l => h`<div class="it ${l.channel === 'system' ? 'sys' : ''}"><div class="small"><b>${l.status || ''}</b> · ${App.fmt(l.on_date || l.at)} <span class="muted">${l.procedure ? '· ' + l.procedure : ''} (${l.channel || 'manual'}${l.user_name ? ', ' + l.user_name : ''})</span></div>
        ${l.reason ? h`<div class="small">Reason: ${l.reason}</div>` : ''}${l.expected_return ? h`<div class="small">Expected return: ${App.fmt(l.expected_return)}</div>` : ''}${l.remarks ? h`<div class="small muted">${l.remarks}</div>` : ''}</div>`)}</div>` : h`<div class="empty">No contacts yet.</div>`}</div>
      <div class="card"><h2>⚠ Reasons for missed appointments</h2>${d.missed.length ? d.missed.map(f => h`<div class="row between" style="padding:7px 0;border-bottom:1px solid var(--line)"><span><b>${f.procedure || 'Visit'}</b> due ${App.fmt(f.scheduled_date)} — ${f.reason ? (f.reason === 'Other' ? f.reason_text : f.reason) : f.status}</span>${App.fuStatusPill(f.status)}</div>`) : h`<div class="empty">No missed appointments recorded.</div>`}</div>`);

    if ($('#px1', el)) { $('#px1', el).onclick = () => App.download('/reports/patient-history' + App.qs({ patient_id: id, format: 'xlsx' })); $('#px2', el).onclick = () => App.download('/reports/patient-history' + App.qs({ patient_id: id, format: 'pdf' })); }
    if ($('#pdel', el)) $('#pdel', el).onclick = async () => {
      if (!await App.confirm(`Permanently delete ${p.name} (${p.pid}) and ALL their visits, payments and follow-ups? This cannot be undone (a backup is kept for 30 days).`, 'Delete patient', true)) return;
      await App.del('/patients/' + id); App.toast('Patient deleted', 'ok'); App.refreshAlerts(); App.go('#/patients');
    };
    $('#pedit', el).onclick = () => {
      const m = App.modal('Edit patient', h`<form id="ef" class="form-grid"><div class="span2"><label>Name</label><input name="name" value="${p.name}" required></div><div><label>Age</label><input type="number" name="age" value="${p.age ?? ''}"></div>
        <div><label>Gender</label><select name="gender"><option value="">—</option>${['Female', 'Male', 'Other'].map(g => h`<option ${g === p.gender ? 'selected' : ''}>${g}</option>`)}</select></div>
        <div><label>Mobile</label><input name="mobile" value="${p.mobile}" required></div><div class="span2"><label>Diagnosis</label><input name="diagnosis" value="${p.diagnosis || ''}"></div>
        <div class="full"><label>Notes</label><textarea name="notes">${p.notes || ''}</textarea></div>
        <div class="full"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="consent" style="width:auto;min-height:0" ${p.consent ? 'checked' : ''}> Consent recorded</label></div>
        <div id="eerr" class="warn hidden full"></div><div class="full row"><button class="btn primary">Save</button></div></form>`);
      m.$('#ef').onsubmit = async e => { e.preventDefault(); try { await App.put('/patients/' + id, App.formData(e.target)); m.close(); App.toast('Saved', 'ok'); App.render(); } catch (ex) { const b = m.$('#eerr'); b.textContent = ex.message; b.classList.remove('hidden'); } };
    };
    $$('[data-tedit]', el).forEach(b => b.onclick = () => {
      const t = d.treatments.find(x => x.id === +b.dataset.tedit);
      const m = App.modal(`Edit course — ${t.procedure}`, h`<form id="tf" class="form-grid"><div><label>Status</label><select name="status">${['Ongoing', 'Completed', 'Discontinued'].map(s => h`<option ${s === t.status ? 'selected' : ''}>${s}</option>`)}</select></div>
        <div><label>Planned sessions</label><input type="number" name="planned_sessions" min="1" value="${t.planned_sessions}"></div><div><label>Package amount (₹)</label><input type="number" name="package_amount" min="0" value="${t.package_amount}"></div>
        <div class="full"><label>Diagnosis</label><input name="diagnosis" value="${t.diagnosis || ''}"></div><div class="full"><label>Notes</label><textarea name="notes">${t.notes || ''}</textarea></div>
        <div class="full small muted">Marking a course Completed or Discontinued closes its open follow-up reminders. Sessions completed (${t.completed_sessions}) are counted from recorded visits.</div>
        <div id="terr" class="warn hidden full"></div><div class="full row"><button class="btn primary">Save</button></div></form>`);
      m.$('#tf').onsubmit = async e => { e.preventDefault(); try { await App.patch('/treatments/' + t.id, App.formData(e.target)); m.close(); App.toast('Course updated', 'ok'); App.refreshAlerts(); App.render(); } catch (ex) { const b = m.$('#terr'); b.textContent = ex.message; b.classList.remove('hidden'); } };
    });
  });

  // ---------------- procedure tracking ----------------
  App.route('procedures', async (el) => {
    const st = { status: '', procedure: '', q: '', from: '', to: '' };
    App.html(el, h`<div class="page-head"><div><h1>Procedure Tracking</h1><div class="sub">Every treatment course — sessions done, payments and status.</div></div><a class="btn primary" href="#/register">➕ Record a procedure</a></div>
      <div class="card"><div class="form-grid" style="margin-bottom:12px"><div><label>Search patient</label><input type="search" id="tq" placeholder="Name / mobile / ID"></div>
        <div><label>Procedure</label><select id="tp">${App.procOptions('', 'All procedures')}</select></div>
        <div><label>Status</label><select id="ts"><option value="">All</option><option>Ongoing</option><option>Completed</option><option>Discontinued</option></select></div>
        <div><label>Started from</label><input type="date" id="tf1"></div><div><label>Started to</label><input type="date" id="tf2"></div></div><div id="tlist"></div></div>`);
    const load = async () => {
      const rows = await App.get('/procedure-tracking' + App.qs(st));
      App.html($('#tlist', el), rows.length ? h`<div class="tbl-wrap"><table><thead><tr><th>Patient</th><th>Procedure</th><th>Started</th><th>Last session</th><th>Sessions</th><th class="num">Collected</th><th class="num">Balance</th><th>Next session</th><th>Status</th></tr></thead><tbody>
        ${rows.map(t => h`<tr><td><a href="#/patient/${t.patient_id}"><b>${t.patient_name}</b></a><div class="small muted">${t.pid}</div></td><td>${t.procedure}</td><td class="nowrap">${App.fmt(t.start_date)}</td><td class="nowrap">${App.fmt(t.last_procedure_date)}</td>
          <td class="nowrap"><b>${t.completed_sessions}</b> / ${t.planned_sessions}<div class="progress" style="width:70px;margin-top:3px"><i style="width:${Math.min(100, Math.round(t.completed_sessions / Math.max(1, t.planned_sessions) * 100))}%"></i></div></td>
          <td class="num">${App.inr(t.paid)}</td><td class="num">${t.balance ? h`<b style="color:var(--amber)">${App.inr(t.balance)}</b>` : '—'}</td><td class="nowrap">${App.fmt(t.next_session)}</td>
          <td><select data-ts="${t.id}" style="min-height:34px;padding:4px 8px">${['Ongoing', 'Completed', 'Discontinued'].map(s => h`<option ${s === t.status ? 'selected' : ''}>${s}</option>`)}</select></td></tr>`)}</tbody></table></div><p class="small muted">${rows.length} course(s)</p>` : h`<div class="empty">No treatment courses match.</div>`);
      $$('[data-ts]', el).forEach(s => s.onchange = async () => { try { await App.patch('/treatments/' + s.dataset.ts, { status: s.value }); App.toast('Status updated', 'ok'); App.refreshAlerts(); load(); } catch (e) { App.err(e); load(); } });
    };
    $('#tq', el).oninput = App.debounce(e => { st.q = e.target.value; load(); });
    $('#tp', el).onchange = e => { st.procedure = e.target.value; load(); }; $('#ts', el).onchange = e => { st.status = e.target.value; load(); };
    $('#tf1', el).onchange = e => { st.from = e.target.value; load(); }; $('#tf2', el).onchange = e => { st.to = e.target.value; load(); };
    await load();
  });
})();
