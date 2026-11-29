'use strict';
// Follow-up cards, update dialog, WhatsApp click-to-send (manual approval), follow-up list & calendar.
(function () {
  const { h, $, $$, esc, raw } = App;

  App.waNumber = m => { const d = String(m || '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };
  App.waMessage = f => {
    const s = App.state.cfg.settings;
    const tpl = f.bucket === 'overdue' ? s.wa_template_overdue : s.wa_template;
    const first = (f.patient_name || '').split(' ')[0];
    return tpl.replace(/\{name\}/g, first).replace(/\{clinic\}/g, s.clinic_name).replace(/\{procedure\}/g, f.procedure || 'follow-up')
      .replace(/\{date\}/g, App.fmt(f.scheduled_date)).replace(/\{session\}/g, f.session_no ? App.ordinal(f.session_no + 1) : 'next');
  };

  // ---- one follow-up as a card ----
  App.fuCard = (f, opts = {}) => {
    const cls = f.bucket === 'closed' ? (f.status === 'Follow-up Completed' ? 'done' : 'closed') : f.bucket;
    return h`<div class="fu ${cls}">
      <div class="head"><div><a class="name" href="#/patient/${f.patient_id}">${f.patient_name}</a>
        <span class="muted small"> ${f.pid}${f.age ? ' · ' + f.age + 'y' : ''}${f.gender ? ' · ' + f.gender[0] : ''} · <a href="tel:${f.mobile}">${f.mobile}</a></span></div>
        <div class="row">${App.bucketPill(f)}${App.fuStatusPill(f.status)}</div></div>
      <div class="meta"><span><b>${f.procedure || 'Consultation'}</b>${f.session_no ? ' · session ' + f.session_no : ''}</span>
        <span>Procedure date: <b>${App.fmt(f.procedure_date)}</b></span><span>Paid: <b>${App.inr(f.amount)}</b></span></div>
      <div class="meta"><span>Next visit: <b>${App.dow(f.scheduled_date)}, ${App.fmt(f.scheduled_date)}</b></span><span>Reminder: <b>${App.fmtShort(f.reminder_date)}</b></span>
        ${f.contacted_on ? h`<span>Last contact: <b>${App.fmtShort(f.contacted_on)}</b></span>` : ''}
        ${f.completed_on ? h`<span>Completed: <b>${App.fmtShort(f.completed_on)}</b></span>` : ''}
        ${f.expected_return ? h`<span>Expected return: <b>${App.fmt(f.expected_return)}</b></span>` : ''}</div>
      ${f.reason ? h`<div class="small">Reason: <b>${f.reason === 'Other' ? f.reason_text : f.reason}</b></div>` : ''}
      ${f.remarks ? h`<div class="small muted">“${f.remarks}”</div>` : ''}
      <div class="actions"><button class="btn sm primary" data-fu="update" data-id="${f.id}">✎ Update contact</button>
        <button class="btn sm wa" data-fu="wa" data-id="${f.id}">💬 WhatsApp</button>
        <a class="btn sm" href="tel:${f.mobile}">📞 Call</a>${opts.noProfile ? '' : h`<a class="btn sm" href="#/patient/${f.patient_id}">Profile</a>`}</div>
    </div>`;
  };
  App.fuList = (list, emptyMsg) => list.length ? h`${list.map(f => App.fuCard(f))}` : h`<div class="empty">${emptyMsg || 'Nothing here 🎉'}</div>`;

  App.afterFuChange = () => { App.refreshAlerts(); App.render(); };

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-fu]'); if (!b) return;
    e.preventDefault();
    try {
      const f = await App.get('/followups/' + b.dataset.id);
      if (b.dataset.fu === 'update') App.fuModal(f); else App.waModal(f);
    } catch (err) { App.err(err); }
  });

  // ---- WhatsApp: generate message, staff reviews, then taps to send ----
  App.waModal = f => {
    const m = App.modal('WhatsApp message', h`<div class="stack"><div class="muted small">To: <b>${f.patient_name}</b> · ${f.mobile}. Review or edit the message — nothing is sent until you tap “Open WhatsApp” and press send there.</div>
      <textarea id="wa-text" rows="6">${App.waMessage(f)}</textarea>
      <div class="row"><button class="btn sm" id="wa-reset">Reset message</button>
      <button class="btn sm" id="wa-copy">Copy</button></div></div>`,
      { footer: h`<button class="btn" data-x>Cancel</button><a class="btn wa" id="wa-go" target="_blank" rel="noopener">💬 Open WhatsApp</a>` });
    const upd = () => { m.$('#wa-go').href = `https://wa.me/${App.waNumber(f.mobile)}?text=${encodeURIComponent(m.$('#wa-text').value)}`; };
    upd(); m.$('#wa-text').addEventListener('input', upd);
    m.$('#wa-reset').onclick = () => { m.$('#wa-text').value = App.waMessage(f); upd(); };
    m.$('#wa-copy').onclick = () => navigator.clipboard.writeText(m.$('#wa-text').value).then(() => App.toast('Copied', 'ok')).catch(() => App.toast('Copy not available', 'err'));
    m.$('[data-x]').onclick = m.close;
    m.$('#wa-go').addEventListener('click', async () => {
      try { await App.post(`/followups/${f.id}/whatsapp`); } catch (_) { /* logging best effort */ }
      App.toast('Opened WhatsApp — remember to mark the contact result after sending.', 'ok'); setTimeout(m.close, 400);
    });
  };

  // ---- update contact status ----
  App.fuModal = f => {
    const cfg = App.state.cfg; const t = App.today();
    const m = App.modal('Update follow-up', h`<form id="ff" class="stack">
      <div><b>${f.patient_name}</b> <span class="muted small">${f.pid} · ${f.mobile}</span><br><span class="small">${f.procedure || 'Consultation'}${f.session_no ? ' · session ' + f.session_no : ''} · due <b>${App.fmt(f.scheduled_date)}</b> ${App.bucketPill(f)}</span></div>
      <div class="chips" id="quick">${[['Contacted – Appointment Confirmed', '✔ Confirmed'], ['Contacted – Planning to Visit', 'Planning to visit'], ['Unable to Reach', 'Unable to reach'], ['Contacted – Not Interested', 'Not interested'], ['Patient Did Not Return', 'Did not return']].map(([v, l]) => h`<span class="chip" data-st="${v}">${l}</span>`)}</div>
      <div class="form-grid">
        <div class="full"><label>Follow-up status</label><select name="status">${cfg.fu_statuses.map(s => h`<option ${s === f.status ? 'selected' : ''}>${s}</option>`)}</select></div>
        <div id="reason-box"><label>Reason (if not returning)</label><select name="reason"><option value="">—</option>${cfg.reasons.map(r => h`<option ${r === f.reason ? 'selected' : ''}>${r}</option>`)}</select></div>
        <div id="reason-other" class="${f.reason === 'Other' ? '' : 'hidden'}"><label>Type the reason</label><input type="text" name="reason_text" value="${f.reason_text || ''}" maxlength="300"></div>
        <div><label>Date contacted</label><input type="date" name="contacted_on" value="${f.contacted_on || t}"></div>
        <div><label>Patient's expected return date</label><input type="date" name="expected_return" value="${f.expected_return || ''}"></div>
        <div><label>Next visit date (reschedule)</label><input type="date" name="scheduled_date" value="${f.scheduled_date}"></div>
        <div class="full"><label>Remarks</label><textarea name="remarks" maxlength="1000">${f.remarks || ''}</textarea></div>
        ${f.treatment_id ? h`<div class="full"><label>Treatment course status</label><select name="set_treatment_status"><option value="">Leave unchanged</option><option>Ongoing</option><option>Completed</option><option>Discontinued</option></select></div>` : ''}
      </div>
      <div id="ferr" class="warn hidden"></div>
      <div class="row"><button class="btn primary">Save</button><button type="button" class="btn" data-x>Cancel</button></div>
      <h3 style="margin-top:6px">Contact history</h3>
      <div class="tl">${f.history.length ? f.history.map(l => h`<div class="it ${l.channel === 'system' ? 'sys' : ''}"><div class="small"><b>${l.status || ''}</b> · ${App.fmt(l.on_date || l.at)} ${l.channel ? h`<span class="muted">(${l.channel}${l.user_name ? ', ' + l.user_name : ''})</span>` : ''}</div>
        ${l.reason ? h`<div class="small">Reason: ${l.reason}</div>` : ''}${l.expected_return ? h`<div class="small">Expected return: ${App.fmt(l.expected_return)}</div>` : ''}${l.remarks ? h`<div class="small muted">${l.remarks}</div>` : ''}</div>`) : h`<div class="muted small">No history yet.</div>`}</div>
    </form>`, { wide: false });
    const f$ = m.$('#ff');
    const sync = () => {
      const st = f$.status.value, other = f$.reason.value === 'Other';
      m.$('#reason-other').classList.toggle('hidden', !other);
      $$('#quick .chip', m.el).forEach(c => c.classList.toggle('on', c.dataset.st === st));
    };
    $$('#quick .chip', m.el).forEach(c => c.onclick = () => { f$.status.value = c.dataset.st; if (c.dataset.st === 'Contacted – Appointment Confirmed' && !f$.expected_return.value) f$.expected_return.value = f$.scheduled_date.value; sync(); });
    f$.status.onchange = sync; f$.reason.onchange = sync; sync();
    m.$('[data-x]').onclick = m.close;
    f$.onsubmit = async e => {
      e.preventDefault(); const d = App.formData(f$);
      if (!d.set_treatment_status) delete d.set_treatment_status;
      try { await App.patch('/followups/' + f.id, d); m.close(); App.toast('Follow-up updated', 'ok'); App.afterFuChange(); }
      catch (err) { const b = m.$('#ferr'); b.textContent = err.message; b.classList.remove('hidden'); }
    };
  };

  // ---------------- Follow-ups page ----------------
  App.route('followups', async (el, r) => {
    const st = { view: r.q.view || 'open', q: '', procedure: '', status: '' };
    const views = [['overdue', '⚠ Overdue'], ['today', 'Due today'], ['week', 'Next 7 days'], ['open', 'All open'], ['closed', 'Closed']];
    App.html(el, h`<div class="page-head"><div><h1>Patient Follow-ups</h1><div class="sub">Contact patients, record the outcome, and nobody gets missed.</div></div>
      ${App.can('reports') ? h`<div class="row"><button class="btn" id="x-xlsx">⬇ Pending list (Excel)</button><button class="btn" id="x-pdf">⬇ PDF</button></div>` : ''}</div>
      <div class="card"><div class="row between" style="margin-bottom:12px"><div class="seg" id="views">${views.map(([v, l]) => h`<button data-v="${v}" class="${v === st.view ? 'on' : ''}">${l}</button>`)}</div></div>
      <div class="form-grid" style="margin-bottom:12px"><div><input type="search" id="fq" placeholder="Search name / mobile / ID / procedure"></div>
        <div><select id="fp">${App.procOptions('', 'All procedures')}</select></div>
        <div><select id="fs"><option value="">All contact statuses</option>${App.state.cfg.fu_statuses.map(s => h`<option>${s}</option>`)}</select></div></div>
      <div id="flist"></div></div>`);
    const load = async () => {
      const list = await App.get('/followups' + App.qs({ view: st.view, q: st.q, procedure: st.procedure, status: st.status }));
      const box = $('#flist', el);
      const msg = { overdue: 'No overdue follow-ups. 🎉', today: 'No follow-ups due today.', week: 'No follow-ups in the next 7 days.', open: 'No open follow-ups.', closed: 'No closed follow-ups.' }[st.view];
      if (st.view === 'open' || st.view === 'week') {
        const g = (k, t, c) => { const x = list.filter(f => f.bucket === k); return x.length ? h`<h3 style="margin:14px 0 8px"><span class="pill ${c}">${t} · ${x.length}</span></h3>${x.map(f => App.fuCard(f))}` : ''; };
        App.html(box, list.length ? h`${g('overdue', 'Overdue', 'red')}${g('today', 'Due today', 'amber')}${g('upcoming', 'Upcoming', 'blue')}` : h`<div class="empty">${msg}</div>`);
      } else App.html(box, App.fuList(list, msg));
    };
    App.seg($('#views', el), v => { st.view = v; load(); });
    $('#fq', el).oninput = App.debounce(e => { st.q = e.target.value; load(); });
    $('#fp', el).onchange = e => { st.procedure = e.target.value; load(); };
    $('#fs', el).onchange = e => { st.status = e.target.value; load(); };
    const x = fmt => () => App.download('/reports/followups-pending' + App.qs({ format: fmt, procedure: st.procedure }));
    if ($('#x-xlsx', el)) { $('#x-xlsx', el).onclick = x('xlsx'); $('#x-pdf', el).onclick = x('pdf'); }
    await load();
  });

  // ---------------- Calendar ----------------
  App.route('calendar', async (el) => {
    const t = App.today(); const st = { mode: 'week', month: t.slice(0, 7), sel: t };
    const mondayOf = iso => { const d = new Date(iso + 'T00:00:00Z'); return App.addDays(iso, -((d.getUTCDay() + 6) % 7)); };
    const ws = mondayOf(t);
    const ranges = { today: [t, t], week: [ws, App.addDays(ws, 6)], next: [App.addDays(ws, 7), App.addDays(ws, 13)] };
    App.html(el, h`<div class="page-head"><div><h1>Follow-up Calendar</h1><div class="sub">Who is due today, this week and next week.</div></div></div>
      <div class="card"><div class="seg" id="cm"><button data-v="today">Today</button><button data-v="week" class="on">This week</button><button data-v="next">Next week</button><button data-v="month">Month</button></div><div id="cbody" style="margin-top:14px"></div></div>`);
    const dayBlock = (d, items) => h`<h3 style="margin:14px 0 8px">${App.dow(d)}, ${App.fmt(d)} ${d === t ? h`<span class="pill amber">Today</span>` : ''} <span class="muted small">${items.length} patient${items.length === 1 ? '' : 's'}</span></h3>${items.length ? items.map(f => App.fuCard(f)) : h`<div class="muted small">No follow-ups scheduled.</div>`}`;
    const draw = async () => {
      const body = $('#cbody', el);
      if (st.mode !== 'month') {
        const [a, b] = ranges[st.mode];
        const data = await App.get('/calendar' + App.qs({ from: st.mode === 'today' || st.mode === 'week' ? '2000-01-01' : a, to: b }));
        const days = []; for (let d = a; d <= b; d = App.addDays(d, 1)) days.push(d);
        const overdueBefore = st.mode === 'today' || st.mode === 'week' ? Object.entries(data.by_day).filter(([d]) => d < a).flatMap(([, v]) => v) : [];
        const total = days.reduce((s, d) => s + (data.by_day[d] || []).length, 0);
        App.html(body, h`<div class="row" style="margin-bottom:6px"><span class="pill blue">${total} due in this period</span>${overdueBefore.length ? h`<span class="pill red">⚠ ${overdueBefore.length} earlier overdue</span>` : ''}</div>
          ${overdueBefore.length ? h`<h3 style="margin:14px 0 8px"><span class="pill red">Overdue from earlier</span></h3>${overdueBefore.map(f => App.fuCard(f))}` : ''}
          ${days.map(d => dayBlock(d, data.by_day[d] || []))}`);
      } else {
        const [y, mo] = st.month.split('-').map(Number); const first = `${st.month}-01`; const gridStart = mondayOf(first);
        const gridEnd = App.addDays(gridStart, 41); const data = await App.get('/calendar' + App.qs({ from: gridStart, to: gridEnd }));
        const cells = []; for (let i = 0; i < 42; i++) { const d = App.addDays(gridStart, i); const items = data.by_day[d] || []; cells.push({ d, items }); }
        App.html(body, h`<div class="row between" style="margin-bottom:10px"><button class="btn sm" id="pm">‹</button><b>${App.monthLabel(st.month)}</b><button class="btn sm" id="nm">›</button></div>
          <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(x => h`<div class="dow">${x}</div>`)}
          ${cells.map(({ d, items }) => h`<button class="day ${d.slice(0, 7) !== st.month ? 'out' : ''} ${d === t ? 'today' : ''} ${d === st.sel ? 'sel' : ''}" data-d="${d}"><span class="n">${+d.slice(8)}</span>${items.length ? h`<span class="dot ${d < t ? 'red' : d === t ? 'amber' : 'blue'}">${items.length}</span>` : ''}</button>`)}</div>
          <div class="muted small" style="margin:8px 0"><span class="dot red">n</span> overdue &nbsp;<span class="dot amber">n</span> today &nbsp;<span class="dot blue">n</span> upcoming</div>
          <div id="daylist">${dayBlock(st.sel, data.by_day[st.sel] || [])}</div>`);
        $('#pm', el).onclick = () => { st.month = App.shiftMonth(st.month, -1); draw(); }; $('#nm', el).onclick = () => { st.month = App.shiftMonth(st.month, 1); draw(); };
        $$('.day', el).forEach(b => b.onclick = () => { st.sel = b.dataset.d; $$('.day', el).forEach(x => x.classList.toggle('sel', x === b)); App.html($('#daylist', el), dayBlock(st.sel, data.by_day[st.sel] || [])); });
      }
    };
    App.seg($('#cm', el), v => { st.mode = v; draw(); });
    await draw();
  });
})();
