'use strict';
// Monthly analytics (with previous-month comparison), procedure-wise revenue analysis, and reports/exports.
(function () {
  const { h, $, $$ } = App;

  const delta = (cur, prev, lowerBetter, money) => {
    if (prev == null) return '';
    const diff = cur - prev;
    if (!diff) return h`<span class="muted">no change vs last month</span>`;
    const pct = prev ? Math.round((diff / prev) * 100) + '%' : 'new';
    const good = lowerBetter ? diff < 0 : diff > 0;
    return h`<span class="${good ? 'up' : 'down'}">${diff > 0 ? '▲' : '▼'} ${money ? App.inr(Math.abs(diff)) : Math.abs(diff)} (${pct})</span> <span class="muted">vs last month</span>`;
  };
  const stat = (label, cur, prev, o = {}) => h`<div class="tile ${o.cls || ''}"><div class="k">${label}</div><div class="v">${o.money ? App.inr(cur) : (o.pct ? cur + '%' : cur)}</div><div class="d">${o.pct ? h`<span class="muted">${prev != null ? 'last month ' + prev + '%' : ''}</span>` : delta(cur, prev, o.lowerBetter, o.money)}</div></div>`;

  App.route('analytics', async (el) => {
    const st = { month: App.today().slice(0, 7), range: '3' };
    const shell = h`<div class="page-head"><div><h1>Monthly Analytics</h1><div class="sub">Patients, procedures, revenue and follow-up performance — compared with the previous month.</div></div>
      <div class="row"><button class="btn sm" id="am-prev">‹</button><input type="month" id="am" style="width:auto"><button class="btn sm" id="am-next">›</button></div></div><div id="abody"></div>`;
    App.html(el, shell);
    const input = $('#am', el); input.value = st.month;
    const load = async () => {
      App.destroyCharts();
      const { current: c, previous: p } = await App.get('/analytics/month' + App.qs({ month: st.month }));
      const pm = App.monthLabel(p.month), cm = App.monthLabel(c.month);
      const G = ['CO2 Laser', 'ND:YAG Laser', 'PRP/GFC', 'MNRF', 'Chemical Peels', 'Other'];
      App.html($('#abody', el), h`
        <h2 style="margin:6px 0 8px">Patient statistics — ${cm}</h2>
        <div class="grid g6">${stat('Patients visited', c.patients.visited, p.patients.visited, { cls: 'teal' })}${stat('New patients', c.patients.new, p.patients.new)}${stat('Returning patients', c.patients.returning, p.patients.returning)}
          ${stat('Had procedures', c.patients.procedure, p.patients.procedure)}${stat('Discontinued treatment', c.patients.discontinued, p.patients.discontinued, { lowerBetter: true })}
          ${stat('Retention (follow-ups completed)', c.followups.retention_pct ?? 0, p.followups.retention_pct, { pct: true, cls: 'green' })}</div>
        <h2 style="margin:18px 0 8px">Procedure statistics</h2>
        <div class="grid g6">${G.map(g => stat(g === 'PRP/GFC' ? 'PRP / GFC sessions' : g === 'Other' ? 'Other procedures' : g, c.procedures.groups[g].count, p.procedures.groups[g].count))}</div>
        <h2 style="margin:18px 0 8px">Revenue statistics</h2>
        <div class="grid g4">${stat('Total monthly collection', c.revenue.total, p.revenue.total, { money: true, cls: 'green' })}${stat('Repeat-session revenue', c.revenue.repeat, p.revenue.repeat, { money: true })}
          ${stat('Avg daily collection', Math.round(c.revenue.total / Math.max(1, c.revenue.daily.filter(d => d.date <= App.today()).length)), Math.round(p.revenue.total / Math.max(1, p.revenue.daily.length)), { money: true })}
          <div class="tile amber"><div class="k">Outstanding treatment balances</div><div class="v">${App.inr(c.revenue.outstanding_total)}</div><div class="d muted">${c.revenue.outstanding_count} ongoing packages</div></div></div>
        <h2 style="margin:18px 0 8px">Follow-up statistics</h2>
        <div class="grid g6">${stat('Follow-ups due', c.followups.due, p.followups.due)}${stat('Completed', c.followups.completed, p.followups.completed, { cls: 'green' })}${stat('Appointments confirmed', c.followups.confirmed, p.followups.confirmed)}
          ${stat('Did not return', c.followups.no_return, p.followups.no_return, { lowerBetter: true })}${stat('Postponed', c.followups.postponed, p.followups.postponed, { lowerBetter: true })}${stat('Could not be contacted', c.followups.unreachable, p.followups.unreachable, { lowerBetter: true })}</div>
        <div class="grid g2" style="margin-top:18px"><div class="card"><h2>Daily collection</h2><div class="chart-box"><canvas id="ch1"></canvas></div></div>
          <div class="card"><h2>Procedures by type</h2><div class="chart-box"><canvas id="ch2"></canvas></div></div>
          <div class="card"><h2>Revenue by procedure — ${cm}</h2><div class="chart-box"><canvas id="ch3"></canvas></div></div>
          <div class="card"><h2>Follow-up outcomes</h2><div class="chart-box"><canvas id="ch4"></canvas></div></div>
          <div class="card"><h2>Patients: new vs returning</h2><div class="chart-box sm"><canvas id="ch5"></canvas></div></div>
          <div class="card"><h2>Collection by payment mode</h2><div class="chart-box sm"><canvas id="ch6"></canvas></div></div></div>
        ${Object.keys(c.followups.reasons).length ? h`<div class="card" style="margin-top:14px"><h2>Reasons patients gave for not returning</h2><div class="chart-box sm"><canvas id="ch7"></canvas></div></div>` : ''}
        <div class="card" style="margin-top:14px"><h2>Procedure-wise revenue & repeat sessions
          <select id="prange" style="width:auto"><option value="1">This month</option><option value="3" selected>Last 3 months</option><option value="6">Last 6 months</option><option value="0">All time</option></select></h2>
          <div id="ptable"></div></div>
        <div class="card" style="margin-top:14px"><h2>Outstanding treatment balances</h2>${c.revenue.outstanding.length ? h`<div class="tbl-wrap"><table><thead><tr><th>Patient</th><th>Procedure</th><th class="num">Package</th><th class="num">Balance</th></tr></thead><tbody>
          ${c.revenue.outstanding.map(o => h`<tr class="clickable" data-pid="${o.patient_id}"><td><b>${o.name}</b> <span class="muted small">${o.pid}</span></td><td>${o.procedure}</td><td class="num">${App.inr(o.package_amount)}</td><td class="num"><b>${App.inr(o.balance)}</b></td></tr>`)}</tbody></table></div>` : h`<div class="empty">No outstanding balances.</div>`}</div>`);
      $$('tr[data-pid]', el).forEach(tr => tr.onclick = () => App.go('#/patient/' + tr.dataset.pid));

      const P = App.palette();
      const dd = c.revenue.daily, pd = p.revenue.daily; const today = App.today();
      const curData = dd.map(d => (d.date > today ? null : d.revenue));
      App.chart($('#ch1', el), { type: 'line', data: { labels: dd.map((_, i) => i + 1), datasets: [
        { label: cm, data: curData, borderColor: P.cur, backgroundColor: P.cur + '22', fill: true, tension: .25, pointRadius: 2 },
        { label: pm, data: pd.map(d => d.revenue).slice(0, dd.length), borderColor: P.prev, borderDash: [5, 4], tension: .25, pointRadius: 0, fill: false }] },
        options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, scales: { y: { beginAtZero: true, ticks: { callback: v => '₹' + v.toLocaleString('en-IN') } }, x: { title: { display: true, text: 'Day of month' } } }, plugins: { tooltip: { callbacks: { label: x => `${x.dataset.label}: ${App.inr(x.parsed.y)}` } } } } });
      App.chart($('#ch2', el), { type: 'bar', data: { labels: G, datasets: [{ label: cm, data: G.map(g => c.procedures.groups[g].count), backgroundColor: P.cur }, { label: pm, data: G.map(g => p.procedures.groups[g].count), backgroundColor: P.prev }] },
        options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
      const bp = c.revenue.byProcedure.filter(r => r.revenue > 0).slice(0, 10);
      App.chart($('#ch3', el), { type: 'bar', data: { labels: bp.map(r => r.name), datasets: [{ label: 'Revenue', data: bp.map(r => r.revenue), backgroundColor: P.cur }] },
        options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: x => App.inr(x.parsed.x) } } }, scales: { x: { ticks: { callback: v => '₹' + v.toLocaleString('en-IN') } } } } });
      const fl = ['completed', 'confirmed', 'postponed', 'no_return', 'unreachable']; const fln = ['Completed', 'Confirmed', 'Postponed', 'Did not return', 'Unable to reach'];
      App.chart($('#ch4', el), { type: 'bar', data: { labels: fln, datasets: [{ label: cm, data: fl.map(k => c.followups[k]), backgroundColor: P.cur }, { label: pm, data: fl.map(k => p.followups[k]), backgroundColor: P.prev }] },
        options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
      App.chart($('#ch5', el), { type: 'bar', data: { labels: [cm, pm], datasets: [{ label: 'New', data: [c.patients.new, p.patients.new], backgroundColor: P.violet }, { label: 'Returning', data: [c.patients.returning, p.patients.returning], backgroundColor: P.cur }] },
        options: { maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } } } });
      const modes = c.revenue.byMode; const mcol = { Cash: P.green, UPI: P.blue, Card: P.amber };
      App.chart($('#ch6', el), { type: 'doughnut', data: { labels: modes.map(m => m.mode), datasets: [{ data: modes.map(m => m.revenue), backgroundColor: modes.map(m => mcol[m.mode] || P.prev) }] },
        options: { maintainAspectRatio: false, plugins: { tooltip: { callbacks: { label: x => `${x.label}: ${App.inr(x.parsed)}` } } } } });
      if ($('#ch7', el)) { const rs = Object.entries(c.followups.reasons).sort((a, b) => b[1] - a[1]); App.chart($('#ch7', el), { type: 'bar', data: { labels: rs.map(r => r[0]), datasets: [{ data: rs.map(r => r[1]), backgroundColor: P.red }] }, options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { precision: 0 } } } } }); }

      const loadProc = async () => {
        const n = +$('#prange', el).value; const t = App.today(); const from = n ? App.addDays(App.shiftMonth(t.slice(0, 7), -(n - 1)) + '-01', 0) : '';
        const rows = await App.get('/analytics/procedures' + App.qs({ from, to: t }));
        const top = rows[0];
        const bestRepeat = rows.filter(r => r.sessions >= 3).sort((a, b) => b.repeat_patient_pct - a.repeat_patient_pct)[0];
        App.html($('#ptable', el), rows.length ? h`<div class="row" style="margin-bottom:10px">${top ? h`<span class="pill green">💰 Highest revenue: ${top.name} (${App.inr(top.revenue)})</span>` : ''}${bestRepeat ? h`<span class="pill blue">🔁 Highest repeat rate: ${bestRepeat.name} (${bestRepeat.repeat_patient_pct}% patients return)</span>` : ''}</div>
          <div class="tbl-wrap"><table><thead><tr><th>Procedure</th><th class="num">Sessions</th><th class="num">Patients</th><th class="num">Revenue</th><th>Share</th><th class="num">Avg / session</th><th class="num">Repeat sessions</th><th class="num">Patients returning</th></tr></thead><tbody>
          ${rows.map(r => h`<tr><td><b>${r.name}</b></td><td class="num">${r.sessions}</td><td class="num">${r.patients}</td><td class="num">${App.inr(r.revenue)}</td>
            <td style="min-width:90px"><div class="progress"><i style="width:${r.share_pct}%"></i></div><span class="small muted">${r.share_pct}%</span></td><td class="num">${App.inr(r.avg_per_session)}</td>
            <td class="num">${r.repeat_sessions} <span class="muted small">(${r.repeat_session_pct}%)</span></td><td class="num">${r.repeat_patients}/${r.patients} <span class="muted small">(${r.repeat_patient_pct}%)</span></td></tr>`)}</tbody></table></div>` : h`<div class="empty">No procedures in this period.</div>`);
      };
      $('#prange', el).onchange = loadProc; await loadProc();
    };
    input.onchange = () => { if (input.value) { st.month = input.value; load(); } };
    $('#am-prev', el).onclick = () => { st.month = App.shiftMonth(st.month, -1); input.value = st.month; load(); };
    $('#am-next', el).onclick = () => { st.month = App.shiftMonth(st.month, 1); input.value = st.month; load(); };
    await load();
  });

  // ---------------- Reports ----------------
  App.route('reports', async (el) => {
    const t = App.today(); const ms = t.slice(0, 8) + '01';
    const defs = [
      { type: 'daily-register', title: 'Daily patient register', desc: 'Every patient seen on a date, with payments.', f: ['date', 'procedure'], dflt: { date: t } },
      { type: 'revenue', title: 'Monthly / period revenue report', desc: 'Daily collection split by Cash, UPI and Card.', f: ['range', 'procedure'], dflt: { from: ms, to: t } },
      { type: 'procedures', title: 'Procedure-wise report', desc: 'Sessions, revenue, average value and repeat rates per procedure.', f: ['range', 'procedure'], dflt: { from: ms, to: t } },
      { type: 'procedure-log', title: 'Procedure log', desc: 'Every procedure performed in the period.', f: ['range', 'procedure'], dflt: { from: ms, to: t } },
      { type: 'followups-pending', title: 'Pending follow-up list', desc: 'All open follow-ups with contact status (overdue flagged).', f: ['range', 'procedure'], dflt: { from: '', to: '' } },
    ];
    App.html(el, h`<div class="page-head"><div><h1>Reports & Exports</h1><div class="sub">Download Excel, printable PDF or CSV. Every export is recorded in the audit log.</div></div></div>
      <div class="grid g2">${defs.map((d, i) => h`<div class="card" data-r="${i}"><h2>${d.title}</h2><p class="muted small" style="margin-top:-4px">${d.desc}</p><div class="form-grid" style="margin-bottom:12px">
        ${d.f.includes('date') ? h`<div><label>Date</label><input type="date" name="date" value="${d.dflt.date}"></div>` : ''}
        ${d.f.includes('range') ? h`<div><label>From</label><input type="date" name="from" value="${d.dflt.from}"></div><div><label>To</label><input type="date" name="to" value="${d.dflt.to}"></div>` : ''}
        ${d.f.includes('procedure') ? h`<div><label>Procedure</label><select name="procedure">${App.procOptions('', 'All procedures')}</select></div>` : ''}</div>
        <div class="row"><button class="btn primary" data-fmt="xlsx">⬇ Excel</button><button class="btn" data-fmt="pdf">⬇ PDF</button><button class="btn" data-fmt="csv">CSV</button><button class="btn" data-fmt="preview">👁 Preview</button></div></div>`)}
        <div class="card"><h2>Individual patient treatment history</h2><p class="muted small" style="margin-top:-4px">Search for a patient, then export their full history.</p>
          <input type="search" id="rp-q" placeholder="Name / mobile / ID" style="margin-bottom:8px"><div id="rp-list"></div><div id="rp-sel"></div></div></div>`);
    $$('[data-r]', el).forEach(card => {
      const d = defs[+card.dataset.r];
      card.addEventListener('click', async e => {
        const b = e.target.closest('[data-fmt]'); if (!b) return;
        const q = {}; $$('input,select', card).forEach(x => { if (x.name && x.value) q[x.name] = x.value; });
        if (b.dataset.fmt === 'preview') {
          try {
            const rep = await App.get(`/reports/${d.type}` + App.qs(q));
            App.modal(rep.title, h`<p class="muted small">${rep.subtitle}</p><div class="tbl-wrap"><table><thead><tr>${rep.columns.map(c => h`<th>${c.label}</th>`)}</tr></thead><tbody>
              ${rep.rows.slice(0, 200).map(r => h`<tr>${rep.columns.map(c => h`<td class="${c.money ? 'num' : ''}">${c.money ? App.inr(r[c.key]) : (r[c.key] ?? '')}</td>`)}</tr>`)}</tbody></table></div>${rep.rows.length ? '' : h`<div class="empty">No data for these filters.</div>`}${rep.rows.length > 200 ? h`<p class="muted small">Showing first 200 rows — download for the full list.</p>` : ''}`, { wide: true, noFocus: true });
          } catch (err) { App.err(err); }
        } else App.download(`/reports/${d.type}` + App.qs({ ...q, format: b.dataset.fmt }));
      });
    });
    const search = App.debounce(async () => {
      const q = $('#rp-q', el).value.trim(); if (q.length < 2) { $('#rp-list', el).innerHTML = ''; return; }
      const rows = await App.get('/patients' + App.qs({ q, limit: 6 }));
      App.html($('#rp-list', el), h`<div class="picker-list">${rows.map(p => h`<div data-p="${p.id}"><b>${p.name}</b> <span class="muted small">${p.pid} · ${p.mobile}</span></div>`)}</div>`);
      $$('#rp-list [data-p]', el).forEach(dv => dv.onclick = () => {
        const p = rows.find(r => r.id === +dv.dataset.p); $('#rp-list', el).innerHTML = '';
        App.html($('#rp-sel', el), h`<div class="sel-patient" style="margin-bottom:10px"><b>${p.name}</b><span class="muted small">${p.pid}</span></div><div class="row"><button class="btn primary" data-x="xlsx">⬇ Excel</button><button class="btn" data-x="pdf">⬇ PDF</button></div>`);
        $$('#rp-sel [data-x]', el).forEach(b => b.onclick = () => App.download('/reports/patient-history' + App.qs({ patient_id: p.id, format: b.dataset.x })));
      });
    });
    $('#rp-q', el).oninput = search;
  });
})();
