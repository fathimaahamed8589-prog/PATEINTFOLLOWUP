'use strict';
const { all: dbAll, get: dbGet, today, monthRange, prevMonth, addDays } = require('./db');
const { FU } = require('./service');

const GROUP_ORDER = ['CO2 Laser', 'ND:YAG Laser', 'PRP/GFC', 'MNRF', 'Chemical Peels', 'Other'];
const PJ = `LEFT JOIN procedures pr ON lower(pr.name) = lower(v.procedure)`;

async function monthStats(ym) {
  const [s, e] = monthRange(ym);
  const all = dbAll; const n1 = async (sql, ...p) => (await dbGet(sql, ...p)).n;

  const visited = await n1(`SELECT COUNT(DISTINCT patient_id) AS n FROM visits WHERE visit_date >= ? AND visit_date < ?`, s, e);
  const newP = await n1(`SELECT COUNT(DISTINCT patient_id) AS n FROM visits WHERE is_new = 1 AND visit_date >= ? AND visit_date < ?`, s, e);
  const returning = await n1(`SELECT COUNT(DISTINCT patient_id) AS n FROM visits WHERE visit_date >= ? AND visit_date < ? AND is_new = 0
      AND patient_id NOT IN (SELECT patient_id FROM visits WHERE is_new = 1 AND visit_date >= ? AND visit_date < ?)`, s, e, s, e);
  const procPatients = await n1(`SELECT COUNT(DISTINCT patient_id) AS n FROM visits WHERE visit_type = 'procedure' AND visit_date >= ? AND visit_date < ?`, s, e);
  const discontinued = await n1(`SELECT COUNT(*) AS n FROM treatments WHERE status = 'Discontinued' AND status_date >= ? AND status_date < ?`, s, e);

  const byGroupRows = await all(`SELECT COALESCE(pr.grp,'Other') AS grp, COUNT(*) n, COALESCE(SUM(v.amount),0) revenue FROM visits v ${PJ}
      WHERE v.visit_type = 'procedure' AND v.visit_date >= ? AND v.visit_date < ? GROUP BY 1`, s, e);
  const groups = {};
  for (const g of GROUP_ORDER) groups[g] = { count: 0, revenue: 0 };
  for (const r of byGroupRows) groups[r.grp] = { count: r.n, revenue: r.revenue };

  const byProcedure = await all(`SELECT COALESCE(v.procedure,'Consultation / follow-up') AS name, COUNT(*) AS visits, COALESCE(SUM(v.amount),0) revenue
      FROM visits v WHERE v.visit_date >= ? AND v.visit_date < ? GROUP BY 1 ORDER BY 3 DESC`, s, e);
  const dailyRows = await all(`SELECT visit_date AS d, COALESCE(SUM(amount),0) revenue, COUNT(DISTINCT patient_id) patients FROM visits
      WHERE visit_date >= ? AND visit_date < ? GROUP BY 1`, s, e);
  const dayMap = Object.fromEntries(dailyRows.map(r => [r.d, r]));
  const daily = [];
  for (let d = s; d < e; d = addDays(d, 1)) daily.push({ date: d, revenue: dayMap[d] ? dayMap[d].revenue : 0, patients: dayMap[d] ? dayMap[d].patients : 0 });
  const total = await n1(`SELECT COALESCE(SUM(amount),0) AS n FROM visits WHERE visit_date >= ? AND visit_date < ?`, s, e);
  const repeat = await n1(`SELECT COALESCE(SUM(amount),0) AS n FROM visits WHERE visit_type='procedure' AND session_no > 1 AND visit_date >= ? AND visit_date < ?`, s, e);
  const byMode = await all(`SELECT COALESCE(payment_mode,'—') AS mode, COALESCE(SUM(amount),0) revenue FROM visits WHERE visit_date >= ? AND visit_date < ? AND amount > 0 GROUP BY 1`, s, e);

  const outstanding = (await all(`SELECT t.id, t.procedure, t.package_amount, p.id AS patient_id, p.pid, p.name,
      t.package_amount - COALESCE((SELECT SUM(amount) FROM visits WHERE treatment_id = t.id),0) AS balance
      FROM treatments t JOIN patients p ON p.id = t.patient_id
      WHERE t.status = 'Ongoing' AND t.package_amount > 0 ORDER BY balance DESC`)).filter(r => r.balance > 0);

  const fu = await all(`SELECT * FROM followups WHERE scheduled_date >= ? AND scheduled_date < ?`, s, e);
  const t = today();
  const due = fu.length;
  const completed = fu.filter(f => f.status === FU.DONE).length;
  const confirmed = fu.filter(f => f.status === FU.CONFIRMED).length;
  const noReturn = fu.filter(f => f.status === FU.NO_RETURN).length;
  const unreachable = fu.filter(f => f.status === FU.UNREACHABLE).length;
  const postponed = fu.filter(f => f.expected_return && f.expected_return > f.scheduled_date && f.status !== FU.DONE).length;
  const notInterested = fu.filter(f => f.status === FU.NOT_INTERESTED).length;
  const overdueOpen = fu.filter(f => ['Pending', FU.PLANNING, FU.CONFIRMED, FU.UNREACHABLE].includes(f.status) && f.scheduled_date < t).length;
  const dueSoFar = fu.filter(f => f.scheduled_date <= t).length;
  const reasons = {};
  for (const f of fu) if (f.reason) { const k = f.reason === 'Other' ? 'Other' : f.reason; reasons[k] = (reasons[k] || 0) + 1; }

  return {
    month: ym, range: [s, e],
    patients: { visited, new: newP, returning, procedure: procPatients, discontinued },
    procedures: { groups, byProcedure: byProcedure.filter(r => r.name !== 'Consultation / follow-up') },
    revenue: { total, repeat, daily, byProcedure, byMode, outstanding_total: outstanding.reduce((a, r) => a + r.balance, 0), outstanding_count: outstanding.length, outstanding: outstanding.slice(0, 15) },
    followups: { due, completed, confirmed, no_return: noReturn, postponed, unreachable, not_interested: notInterested, overdue_open: overdueOpen,
      retention_pct: dueSoFar ? Math.round((completed / dueSoFar) * 100) : null, reasons },
  };
}

async function compare(ym) {
  const cur = await monthStats(ym), prev = await monthStats(prevMonth(ym));
  return { current: cur, previous: prev };
}

// Procedure-wise revenue + repeat-session analysis over a date range
async function procedureAnalysis(from, to, procedure) {
  const where = [`v.visit_type = 'procedure'`, `v.procedure IS NOT NULL`], p = [];
  if (from) { where.push('v.visit_date >= ?'); p.push(from); }
  if (to) { where.push('v.visit_date <= ?'); p.push(to); }
  if (procedure) { where.push('v.procedure = ?'); p.push(procedure); }
  const rows = await dbAll(`SELECT v.procedure AS name, COALESCE(pr.grp,'Other') AS grp, COUNT(*) AS sessions, COUNT(DISTINCT v.patient_id) AS patients,
      COALESCE(SUM(v.amount),0) AS revenue, SUM(CASE WHEN v.session_no > 1 THEN 1 ELSE 0 END) AS repeat_sessions,
      COALESCE(SUM(CASE WHEN v.session_no > 1 THEN v.amount ELSE 0 END),0) AS repeat_revenue
      FROM visits v ${PJ} WHERE ${where.join(' AND ')} GROUP BY v.procedure, pr.grp ORDER BY revenue DESC`, ...p);
  const repeatPatients = await dbAll(`SELECT procedure AS name, COUNT(*) AS n FROM (
      SELECT v.procedure, v.patient_id FROM visits v WHERE ${where.join(' AND ')} GROUP BY v.procedure, v.patient_id HAVING COUNT(*) > 1) x GROUP BY procedure`, ...p);
  const rp = Object.fromEntries(repeatPatients.map(r => [r.name, r.n]));
  const totalRev = rows.reduce((s, r) => s + r.revenue, 0);
  return rows.map(r => ({
    ...r,
    avg_per_session: r.sessions ? Math.round(r.revenue / r.sessions) : 0,
    repeat_patients: rp[r.name] || 0,
    repeat_patient_pct: r.patients ? Math.round(((rp[r.name] || 0) / r.patients) * 100) : 0,
    repeat_session_pct: r.sessions ? Math.round((r.repeat_sessions / r.sessions) * 100) : 0,
    share_pct: totalRev ? Math.round((r.revenue / totalRev) * 100) : 0,
  }));
}

module.exports = { monthStats, compare, procedureAnalysis };
