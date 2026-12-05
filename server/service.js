'use strict';
// Business logic: patients, treatments, visits, automatic follow-up creation & tracking.
const { all, get, run, insert, tx, today, addDays, isDate, reminderDays, weekStart } = require('./db');

const FU = {
  PENDING: 'Pending',
  PLANNING: 'Contacted – Planning to Visit',
  CONFIRMED: 'Contacted – Appointment Confirmed',
  NOT_INTERESTED: 'Contacted – Not Interested',
  UNREACHABLE: 'Unable to Reach',
  DONE: 'Follow-up Completed',
  NO_RETURN: 'Patient Did Not Return',
};
const FU_STATUSES = Object.values(FU);
const FU_OPEN = [FU.PENDING, FU.PLANNING, FU.CONFIRMED, FU.UNREACHABLE];
const FU_CLOSED = [FU.NOT_INTERESTED, FU.DONE, FU.NO_RETURN];
const REASONS = ['Financial constraints', 'Busy schedule', 'Treatment completed', 'No improvement',
  'Side effects / discomfort', 'Patient shifted to another clinic', 'Not interested', 'Other'];
const OPEN_IN = FU_OPEN.map(() => '?').join(',');

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = msg => new HttpError(400, msg);
const nul = v => (v === undefined || v === '' ? null : v);
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const int = (v, d = 0) => Math.trunc(num(v, d));
const str = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max) || null);

function cleanMobile(m) {
  const digits = String(m || '').replace(/[^\d+]/g, '');
  const only = digits.replace(/\D/g, '');
  if (only.length < 10 || only.length > 13) throw bad('Enter a valid mobile number (10 digits).');
  return only.length > 10 ? '+' + only : only;
}
function reqDate(v, label) { if (!isDate(v)) throw bad(`${label} must be a valid date.`); return v; }
function optDate(v, label) { if (v == null || v === '') return null; return reqDate(v, label); }

async function ensureProcedure(name, grp) {
  if (!name) return;
  await run('INSERT INTO procedures (name, grp) VALUES (?, ?) ON CONFLICT DO NOTHING', name, grp || 'Other');
}

// ---------------- follow-ups ----------------
async function createFollowup({ patient_id, treatment_id, visit_id, procedure, session_no, amount, procedure_date, scheduled_date }) {
  const reminder = addDays(scheduled_date, -(await reminderDays()));
  const id = await insert(`INSERT INTO followups (patient_id, treatment_id, visit_id, procedure, session_no, amount, procedure_date, scheduled_date, reminder_date, status)
    VALUES (?,?,?,?,?,?,?,?,?, 'Pending')`, patient_id, nul(treatment_id), nul(visit_id), nul(procedure), nul(session_no), amount || 0, nul(procedure_date), scheduled_date, reminder);
  await run(`INSERT INTO followup_log (followup_id, patient_id, on_date, status, remarks, channel) VALUES (?,?,?,?,?,?)`, id, patient_id, today(), 'Pending', `Follow-up auto-created for ${scheduled_date}`, 'system');
  return id;
}

// When a patient actually returns, their open follow-ups are closed automatically.
async function closeOpenFollowups(patient_id, treatment_id, visit_date, user) {
  const tcond = treatment_id ? ' AND (treatment_id IS NULL OR treatment_id = ?)' : '';
  const rows = await all(`SELECT id FROM followups WHERE patient_id = ? AND status IN (${OPEN_IN})${tcond}`,
    patient_id, ...FU_OPEN, ...(treatment_id ? [treatment_id] : []));
  for (const r of rows) {
    await run(`UPDATE followups SET status = ?, completed_on = ? WHERE id = ?`, FU.DONE, visit_date, r.id);
    await run(`INSERT INTO followup_log (followup_id, patient_id, on_date, status, remarks, channel, user_id) VALUES (?,?,?,?,?,?,?)`, r.id, patient_id, visit_date, FU.DONE, 'Patient visited the clinic', 'system', user ? user.id : null);
  }
}

async function updateFollowup(id, b, user) {
  const f = await get('SELECT * FROM followups WHERE id = ?', id);
  if (!f) throw new HttpError(404, 'Follow-up not found.');
  return tx(async () => {
    const status = b.status || f.status;
    if (!FU_STATUSES.includes(status)) throw bad('Invalid follow-up status.');
    let reason = b.reason !== undefined ? nul(b.reason) : f.reason;
    if (reason && !REASONS.includes(reason)) throw bad('Invalid reason.');
    let reason_text = b.reason_text !== undefined ? str(b.reason_text, 300) : f.reason_text;
    if (reason !== 'Other' && b.reason !== undefined) reason_text = null;
    if (reason === 'Other' && !reason_text) throw bad('Please type the reason (Other).');
    const expected = b.expected_return !== undefined ? optDate(b.expected_return, 'Expected return date') : f.expected_return;
    const remarks = b.remarks !== undefined ? str(b.remarks, 1000) : f.remarks;
    const contacted_on = status !== FU.PENDING ? (optDate(b.contacted_on, 'Contacted date') || f.contacted_on || today()) : f.contacted_on;
    let scheduled = f.scheduled_date, reminder = f.reminder_date;
    if (b.scheduled_date && b.scheduled_date !== f.scheduled_date) {
      scheduled = reqDate(b.scheduled_date, 'New visit date');
      reminder = addDays(scheduled, -(await reminderDays()));
    }
    const completed_on = status === FU.DONE ? (f.completed_on || today()) : null;
    await run(`UPDATE followups SET status=?, reason=?, reason_text=?, expected_return=?, remarks=?, contacted_on=?, completed_on=?, scheduled_date=?, reminder_date=? WHERE id=?`, status, reason, reason_text, expected, remarks, contacted_on, completed_on, scheduled, reminder, id);
    let note = remarks;
    if (scheduled !== f.scheduled_date) note = `${note ? note + ' · ' : ''}Rescheduled ${f.scheduled_date} → ${scheduled}`;
    await run(`INSERT INTO followup_log (followup_id, patient_id, on_date, status, reason, expected_return, remarks, channel, user_id) VALUES (?,?,?,?,?,?,?,?,?)`, id, f.patient_id, contacted_on || today(), status, reason === 'Other' ? `Other: ${reason_text}` : reason, expected, note, nul(b.channel) || 'manual', user.id);
    // optional: reflect on the treatment record
    if (f.treatment_id && ['Ongoing', 'Completed', 'Discontinued'].includes(b.set_treatment_status)) {
      await setTreatmentStatus(f.treatment_id, b.set_treatment_status);
    }
    return await get('SELECT * FROM followups WHERE id = ?', id);
  });
}

async function logWhatsApp(id, user) {
  const f = await get('SELECT * FROM followups WHERE id = ?', id);
  if (!f) throw new HttpError(404, 'Follow-up not found.');
  await run(`INSERT INTO followup_log (followup_id, patient_id, on_date, status, remarks, channel, user_id) VALUES (?,?,?,?,?,?,?)`, id, f.patient_id, today(), f.status, 'WhatsApp message opened (sent manually by staff)', 'whatsapp', user.id);
}

const FU_SELECT = `SELECT f.*, p.pid, p.name AS patient_name, p.age, p.gender, p.mobile
  FROM followups f JOIN patients p ON p.id = f.patient_id`;

function decorateFollowup(f, t = today()) {
  const open = FU_OPEN.includes(f.status);
  let bucket = 'closed';
  if (open) bucket = f.scheduled_date < t ? 'overdue' : f.scheduled_date === t ? 'today' : 'upcoming';
  const days = Math.round((Date.parse(f.scheduled_date) - Date.parse(t)) / 86400000);
  const reminderDue = open && f.reminder_date <= t && f.scheduled_date >= t;
  return { ...f, open, bucket, days_to_visit: days, reminder_due: reminderDue };
}

async function listFollowups(opts = {}) {
  const t = today();
  const where = [], params = [];
  const view = opts.view || 'open';
  if (view === 'open') { where.push(`f.status IN (${OPEN_IN})`); params.push(...FU_OPEN); }
  else if (view === 'overdue') { where.push(`f.status IN (${OPEN_IN}) AND f.scheduled_date < ?`); params.push(...FU_OPEN, t); }
  else if (view === 'today') { where.push(`f.status IN (${OPEN_IN}) AND f.scheduled_date = ?`); params.push(...FU_OPEN, t); }
  else if (view === 'week') { where.push(`f.status IN (${OPEN_IN}) AND f.scheduled_date >= ? AND f.scheduled_date <= ?`); params.push(...FU_OPEN, t, addDays(t, 7)); }
  else if (view === 'closed') { where.push(`f.status IN (${FU_CLOSED.map(() => '?').join(',')})`); params.push(...FU_CLOSED); }
  if (opts.status) { where.push('f.status = ?'); params.push(opts.status); }
  if (opts.procedure) { where.push('f.procedure = ?'); params.push(opts.procedure); }
  if (opts.from) { where.push('f.scheduled_date >= ?'); params.push(opts.from); }
  if (opts.to) { where.push('f.scheduled_date <= ?'); params.push(opts.to); }
  if (opts.patient_id) { where.push('f.patient_id = ?'); params.push(opts.patient_id); }
  if (opts.q) {
    where.push('(p.name LIKE ? OR p.mobile LIKE ? OR p.pid LIKE ? OR f.procedure LIKE ?)');
    const l = `%${opts.q}%`; params.push(l, l, l, l);
  }
  const sql = `${FU_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY f.scheduled_date ASC, f.id ASC LIMIT ${Math.min(int(opts.limit, 500), 2000)}`;
  return (await all(sql, ...params)).map(f => decorateFollowup(f, t));
}

async function getFollowup(id) {
  const f = await get(`${FU_SELECT} WHERE f.id = ?`, id);
  if (!f) throw new HttpError(404, 'Follow-up not found.');
  const history = await all('SELECT l.*, u.name AS user_name FROM followup_log l LEFT JOIN users u ON u.id = l.user_id WHERE followup_id = ? ORDER BY l.id DESC', id);
  return { ...decorateFollowup(f), history };
}

// Notifications computed live from the follow-up table (no background job to fail)
async function notifications() {
  const t = today();
  const open = (await all(`${FU_SELECT} WHERE f.status IN (${OPEN_IN}) AND (f.reminder_date <= ? OR f.scheduled_date <= ?) ORDER BY f.scheduled_date`, ...FU_OPEN, t, t)).map(f => decorateFollowup(f, t));
  const overdue = open.filter(f => f.bucket === 'overdue');
  const dueToday = open.filter(f => f.bucket === 'today');
  const upcoming = open.filter(f => f.bucket === 'upcoming' && f.reminder_due);
  return { today: t, overdue, due_today: dueToday, reminders: upcoming,
    count: overdue.length + dueToday.length + upcoming.length };
}

// ---------------- treatments ----------------
async function paidFor(treatment_id) {
  return (await get('SELECT COALESCE(SUM(amount),0) AS s FROM visits WHERE treatment_id = ?', treatment_id)).s;
}
async function decorateTreatment(t) {
  const paid = await paidFor(t.id);
  return { ...t, paid, balance: t.package_amount > 0 ? Math.max(0, t.package_amount - paid) : 0 };
}
async function setTreatmentStatus(id, status) {
  await run('UPDATE treatments SET status = ?, status_date = ? WHERE id = ?', status, today(), id);
}
async function refreshTreatment(id) {
  const t = await get('SELECT * FROM treatments WHERE id = ?', id);
  if (!t) return;
  const m = (await get(`SELECT COALESCE(MAX(session_no),0) AS m FROM visits WHERE treatment_id = ? AND visit_type = 'procedure'`, id)).m;
  const completed = Math.max(m, 0);
  const planned = Math.max(t.planned_sessions, completed, 1);
  await run('UPDATE treatments SET completed_sessions = ?, planned_sessions = ? WHERE id = ?', completed, planned, id);
  if (t.status === 'Ongoing' && completed >= planned) await setTreatmentStatus(id, 'Completed');
}

// ---------------- visits ----------------
// Core write path used by both patient registration and the daily register.
async function addVisit(v, user) {
  const visit_id = await insert(`INSERT INTO visits (patient_id, treatment_id, visit_date, is_new, visit_type, procedure, session_no, amount, payment_mode, next_visit_date, remarks, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, v.patient_id, nul(v.treatment_id), v.visit_date, v.is_new ? 1 : 0, v.visit_type, nul(v.procedure), nul(v.session_no),
      v.amount || 0, nul(v.payment_mode), nul(v.next_visit_date), nul(v.remarks), user ? user.id : null);
  if (v.treatment_id) {
    if (v.visit_type === 'procedure') {
      const t = await get('SELECT * FROM treatments WHERE id = ?', v.treatment_id);
      const newCompleted = Math.max(t.completed_sessions, v.session_no || 0);
      await run('UPDATE treatments SET completed_sessions = ?, planned_sessions = ? WHERE id = ?', newCompleted, Math.max(t.planned_sessions, newCompleted), t.id);
      if (t.status !== 'Ongoing' && !v.keep_status) await setTreatmentStatus(t.id, 'Ongoing'); // returning patient re-opens a course
      await refreshTreatment(t.id);
    }
  }
  await closeOpenFollowups(v.patient_id, v.treatment_id, v.visit_date, user);
  let followup_id = null;
  if (v.next_visit_date) {
    followup_id = await createFollowup({
      patient_id: v.patient_id, treatment_id: v.treatment_id, visit_id, procedure: v.procedure, session_no: v.session_no,
      amount: v.amount, procedure_date: v.visit_type === 'procedure' ? v.visit_date : v.visit_date, scheduled_date: v.next_visit_date,
    });
  }
  return { visit_id, followup_id };
}

function validateVisitCommon(b) {
  const visit_date = b.visit_date ? reqDate(b.visit_date, 'Visit date') : today();
  const visit_type = ['procedure', 'consultation', 'followup'].includes(b.visit_type) ? b.visit_type : null;
  if (!visit_type) throw bad('Choose whether a procedure was performed or only consultation/follow-up.');
  const amount = num(b.amount);
  if (amount < 0) throw bad('Amount cannot be negative.');
  const payment_mode = nul(b.payment_mode);
  if (amount > 0 && !['Cash', 'UPI', 'Card'].includes(payment_mode)) throw bad('Choose a payment mode (Cash / UPI / Card).');
  if (payment_mode && !['Cash', 'UPI', 'Card'].includes(payment_mode)) throw bad('Invalid payment mode.');
  const next_visit_date = optDate(b.next_visit_date, 'Next visit date');
  if (next_visit_date && next_visit_date < visit_date) throw bad('Next visit date cannot be before the visit date.');
  return { visit_date, visit_type, amount, payment_mode, next_visit_date };
}

async function recordDailyVisit(b, user) {
  return tx(async () => {
    const c = validateVisitCommon(b);
    let patient_id = int(b.patient_id), is_new = 0;
    if (!patient_id) {
      if (!b.new_patient) throw bad('Select an existing patient or enter a new patient.');
      patient_id = await insertPatient({ ...b.new_patient, first_visit_date: c.visit_date }, user).id;
      is_new = 1;
    } else if (!await get('SELECT 1 FROM patients WHERE id = ?', patient_id)) throw new HttpError(404, 'Patient not found.');

    let treatment_id = int(b.treatment_id) || null;
    let procedure = str(b.procedure, 120), session_no = b.session_no ? int(b.session_no) : null;
    if (c.visit_type === 'procedure') {
      if (!procedure && !treatment_id) throw bad('Select the procedure performed today.');
      if (treatment_id) {
        const t = await get('SELECT * FROM treatments WHERE id = ? AND patient_id = ?', treatment_id, patient_id);
        if (!t) throw bad('That treatment course does not belong to this patient.');
        procedure = t.procedure;
        if (!session_no) session_no = t.completed_sessions + 1;
      } else {
        await ensureProcedure(procedure);
        session_no = session_no || 1;
        const planned = Math.max(int(b.planned_sessions, 1), session_no, 1);
        const tr = await insert(`INSERT INTO treatments (patient_id, procedure, diagnosis, start_date, planned_sessions, completed_sessions, package_amount, status, notes)
          VALUES (?,?,?,?,?,?,?,'Ongoing',?)`, patient_id, procedure, str(b.diagnosis, 300), c.visit_date, planned, 0, num(b.package_amount), str(b.treatment_notes, 500));
        treatment_id = tr;
      }
    } else if (treatment_id) {
      if (!await get('SELECT 1 FROM treatments WHERE id = ? AND patient_id = ?', treatment_id, patient_id)) throw bad('That treatment course does not belong to this patient.');
    }
    const res = await addVisit({ ...c, patient_id, treatment_id, is_new, procedure: c.visit_type === 'procedure' ? procedure : (procedure || null),
      session_no: c.visit_type === 'procedure' ? session_no : null, remarks: str(b.remarks, 1000) }, user);
    return { patient_id, treatment_id, ...res };
  });
}

async function deleteVisit(id) {
  return tx(async () => {
    const v = await get('SELECT * FROM visits WHERE id = ?', id);
    if (!v) throw new HttpError(404, 'Visit not found.');
    await run('DELETE FROM followups WHERE visit_id = ?', id);
    await run('DELETE FROM visits WHERE id = ?', id);
    if (v.treatment_id) await refreshTreatment(v.treatment_id);
    return v;
  });
}

// ---------------- patients ----------------
async function insertPatient(b, user) {
  const name = str(b.name, 120);
  if (!name) throw bad('Patient name is required.');
  const mobile = cleanMobile(b.mobile);
  const age = b.age === '' || b.age == null ? null : int(b.age);
  if (age != null && (age < 0 || age > 120)) throw bad('Enter a valid age.');
  const gender = b.gender ? String(b.gender) : null;
  if (gender && !['Female', 'Male', 'Other'].includes(gender)) throw bad('Invalid gender.');
  const first = b.first_visit_date ? reqDate(b.first_visit_date, 'Date of first visit') : today();
  const consent = b.consent ? 1 : 0;
  const id = await insert(`INSERT INTO patients (name, age, gender, mobile, first_visit_date, diagnosis, notes, consent, consent_date, created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, name, age, gender, mobile, first, str(b.diagnosis, 300), str(b.notes, 2000), consent, consent ? today() : null, user ? user.id : null);
  const pid = 'P' + String(id).padStart(5, '0');
  await run('UPDATE patients SET pid = ? WHERE id = ?', pid, id);
  return { id, pid };
}

async function registerPatient(b, user) {
  return tx(async () => {
    if (!b.force) {
      const dup = await all('SELECT id, pid, name, age, mobile FROM patients WHERE mobile = ?', cleanMobile(b.mobile));
      if (dup.length) { const e = new HttpError(409, 'A patient with this mobile number already exists.'); e.duplicates = dup; throw e; }
    }
    const first = b.first_visit_date ? reqDate(b.first_visit_date, 'Date of first visit') : today();
    const p = await insertPatient({ ...b, first_visit_date: first }, user);
    const procedure = str(b.procedure, 120);
    const amount = num(b.amount_collected);
    const mode = nul(b.payment_mode) || (amount > 0 ? 'Cash' : null);
    const next = optDate(b.next_visit_date, 'Next follow-up date');
    if (procedure) {
      await ensureProcedure(procedure);
      const pdate = b.procedure_date ? reqDate(b.procedure_date, 'Date of procedure') : first;
      const completed = Math.max(0, int(b.sessions_completed));
      const planned = Math.max(int(b.planned_sessions, 1), completed, 1);
      const tr = await insert(`INSERT INTO treatments (patient_id, procedure, diagnosis, start_date, planned_sessions, completed_sessions, package_amount, status, notes)
        VALUES (?,?,?,?,?,?,?,'Ongoing',?)`, p.id, procedure, str(b.diagnosis, 300), pdate, planned, 0, num(b.package_amount), str(b.notes, 500));
      const tid = tr;
      if (first < pdate) await addVisit({ patient_id: p.id, visit_date: first, is_new: 1, visit_type: 'consultation', amount: 0, remarks: 'First consultation' }, user);
      await addVisit({
        patient_id: p.id, treatment_id: tid, visit_date: pdate, is_new: first === pdate ? 1 : 0,
        visit_type: completed > 0 ? 'procedure' : 'consultation', procedure, session_no: completed > 0 ? completed : null,
        amount, payment_mode: mode, next_visit_date: next, remarks: str(b.notes, 1000),
      }, user);
      await refreshTreatment(tid);
    } else {
      await addVisit({ patient_id: p.id, visit_date: first, is_new: 1, visit_type: 'consultation', amount, payment_mode: mode, next_visit_date: next, remarks: str(b.notes, 1000) || 'First consultation' }, user);
    }
    return p;
  });
}

async function updatePatient(id, b) {
  const p = await get('SELECT * FROM patients WHERE id = ?', id);
  if (!p) throw new HttpError(404, 'Patient not found.');
  const m = { ...p, ...b };
  const name = str(m.name, 120); if (!name) throw bad('Patient name is required.');
  const age = m.age === '' || m.age == null ? null : int(m.age);
  const consent = m.consent ? 1 : 0;
  await run(`UPDATE patients SET name=?, age=?, gender=?, mobile=?, diagnosis=?, notes=?, consent=?, consent_date=? WHERE id=?`, name, age, nul(m.gender), cleanMobile(m.mobile), str(m.diagnosis, 300), str(m.notes, 2000), consent, consent ? (p.consent_date || today()) : null, id);
}

async function updateTreatment(id, b) {
  const t = await get('SELECT * FROM treatments WHERE id = ?', id);
  if (!t) throw new HttpError(404, 'Treatment not found.');
  const planned = Math.max(int(b.planned_sessions, t.planned_sessions), t.completed_sessions, 1);
  const pkg = Math.max(0, num(b.package_amount, t.package_amount));
  await run('UPDATE treatments SET planned_sessions = ?, package_amount = ?, notes = ?, diagnosis = ? WHERE id = ?', planned, pkg, b.notes !== undefined ? str(b.notes, 500) : t.notes, b.diagnosis !== undefined ? str(b.diagnosis, 300) : t.diagnosis, id);
  if (b.status && b.status !== t.status) {
    if (!['Ongoing', 'Completed', 'Discontinued'].includes(b.status)) throw bad('Invalid treatment status.');
    await setTreatmentStatus(id, b.status);
    if (b.status !== 'Ongoing') { // stop reminders for a finished/stopped course
      const closeAs = b.status === 'Completed' ? FU.DONE : FU.NO_RETURN;
      const open = await all(`SELECT id, patient_id FROM followups WHERE treatment_id = ? AND status IN (${OPEN_IN})`, id, ...FU_OPEN);
      for (const f of open) {
        await run('UPDATE followups SET status = ?, completed_on = ? WHERE id = ?', closeAs, b.status === 'Completed' ? today() : null, f.id);
        await run(`INSERT INTO followup_log (followup_id, patient_id, on_date, status, remarks, channel) VALUES (?,?,?,?,?,?)`, f.id, f.patient_id, today(), closeAs, `Treatment marked ${b.status}`, 'system');
      }
    }
  }
  await refreshTreatment(id);
  return await decorateTreatment(await get('SELECT * FROM treatments WHERE id = ?', id));
}

async function getPatient(id) {
  const p = await get('SELECT * FROM patients WHERE id = ?', id);
  if (!p) throw new HttpError(404, 'Patient not found.');
  const treatments = await Promise.all((await all('SELECT * FROM treatments WHERE patient_id = ? ORDER BY start_date DESC, id DESC', id)).map(decorateTreatment));
  const visits = await all(`SELECT v.*, u.name AS staff FROM visits v LEFT JOIN users u ON u.id = v.created_by
    WHERE v.patient_id = ? ORDER BY v.visit_date DESC, v.id DESC`, id);
  const followups = (await all(`${FU_SELECT} WHERE f.patient_id = ? ORDER BY f.scheduled_date DESC, f.id DESC`, id)).map(f => decorateFollowup(f));
  const contacts = await all(`SELECT l.*, f.procedure, u.name AS user_name FROM followup_log l JOIN followups f ON f.id = l.followup_id
    LEFT JOIN users u ON u.id = l.user_id WHERE l.patient_id = ? ORDER BY l.id DESC`, id);
  const t = today();
  const upcoming = followups.filter(f => f.open && f.scheduled_date >= t);
  const missed = followups.filter(f => f.reason || f.status === FU.NO_RETURN || f.status === FU.NOT_INTERESTED);
  const totalPaid = visits.reduce((s, v) => s + v.amount, 0);
  const outstanding = treatments.filter(x => x.status === 'Ongoing').reduce((s, x) => s + x.balance, 0);
  return { patient: p, treatments, visits, followups, contacts, upcoming, missed, totals: { paid: totalPaid, outstanding, visits: visits.length } };
}

async function listPatients(q, limit = 50) {
  const l = `%${(q || '').trim()}%`;
  const lim = Math.min(int(limit, 50), 200);
  return await all(`SELECT p.id, p.pid, p.name, p.age, p.gender, p.mobile, p.first_visit_date,
      (SELECT MAX(visit_date) FROM visits WHERE patient_id = p.id) AS last_visit,
      (SELECT COUNT(*) FROM treatments WHERE patient_id = p.id AND status = 'Ongoing') AS ongoing
    FROM patients p WHERE (? = '%%') OR p.name LIKE ? OR p.mobile LIKE ? OR p.pid LIKE ?
    ORDER BY (SELECT MAX(visit_date) FROM visits WHERE patient_id = p.id) DESC, p.id DESC LIMIT ${lim}`, l, l, l, l);
}

// Universal search: name, mobile, patient ID, procedure name, date of procedure
async function universalSearch(q) {
  q = (q || '').trim();
  if (!q) return [];
  let date = null;
  const dm = q.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (dm) date = `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
  else if (isDate(q)) date = q;
  const l = `%${q}%`;
  const rows = await all(`SELECT DISTINCT p.id, p.pid, p.name, p.age, p.gender, p.mobile,
      (SELECT MAX(visit_date) FROM visits WHERE patient_id = p.id) AS last_visit,
      (SELECT STRING_AGG(DISTINCT procedure, ',') FROM treatments WHERE patient_id = p.id) AS procedures
    FROM patients p
    WHERE p.name LIKE ? OR p.mobile LIKE ? OR p.pid LIKE ?
      OR EXISTS (SELECT 1 FROM treatments t WHERE t.patient_id = p.id AND t.procedure LIKE ?)
      OR EXISTS (SELECT 1 FROM visits v WHERE v.patient_id = p.id AND v.procedure LIKE ?)
      ${date ? 'OR EXISTS (SELECT 1 FROM visits v WHERE v.patient_id = p.id AND v.visit_date = ?)' : ''}
    ORDER BY last_visit DESC LIMIT 60`, ...[l, l, l, l, l].concat(date ? [date] : []));
  return rows;
}

// ---------------- daily register & dashboard ----------------
async function dailyRegister(date) {
  const visits = await all(`SELECT v.*, p.pid, p.name AS patient_name, p.age, p.mobile, u.name AS staff
    FROM visits v JOIN patients p ON p.id = v.patient_id LEFT JOIN users u ON u.id = v.created_by
    WHERE v.visit_date = ? ORDER BY v.id DESC`, date);
  const patients = new Set(visits.map(v => v.patient_id));
  const procPatients = new Set(visits.filter(v => v.visit_type === 'procedure').map(v => v.patient_id));
  const newP = new Set(visits.filter(v => v.is_new).map(v => v.patient_id));
  const consultOnly = new Set([...patients].filter(id => !procPatients.has(id)));
  const summary = {
    date,
    total_patients: patients.size,
    new_patients: newP.size,
    followup_patients: [...patients].filter(id => !newP.has(id)).length,
    procedure_patients: procPatients.size,
    consultation_only: consultOnly.size,
    procedures: visits.filter(v => v.visit_type === 'procedure').length,
    revenue: visits.reduce((s, v) => s + v.amount, 0),
    by_mode: { Cash: 0, UPI: 0, Card: 0 },
  };
  for (const v of visits) if (v.payment_mode) summary.by_mode[v.payment_mode] += v.amount;
  return { summary, visits };
}

async function dashboard() {
  const t = today();
  const reg = await dailyRegister(t);
  const all = await listFollowups({ view: 'open', limit: 2000 });
  const overdue = all.filter(f => f.bucket === 'overdue');
  const dueToday = all.filter(f => f.bucket === 'today');
  const next7 = all.filter(f => f.bucket === 'upcoming' && f.scheduled_date <= addDays(t, 7));
  const expectedToday = all.filter(f => f.scheduled_date === t || f.expected_return === t);
  return {
    today: t, summary: reg.summary, visits: reg.visits.slice(0, 8),
    overdue, due_today: dueToday, next7, expected_today: expectedToday,
    counts: { overdue: overdue.length, due_today: dueToday.length, next7: next7.length, expected_today: expectedToday.length },
  };
}

// calendar: counts per day for a month + list for a range
async function calendar(from, to) {
  const rows = await listFollowups({ view: 'open', from, to, limit: 2000 });
  const byDay = {};
  for (const r of rows) (byDay[r.scheduled_date] = byDay[r.scheduled_date] || []).push(r);
  const t = today();
  const ws = weekStart(t);
  return { today: t, week_start: ws, this_week: [ws, addDays(ws, 6)], next_week: [addDays(ws, 7), addDays(ws, 13)], by_day: byDay };
}

module.exports = {
  FU, FU_STATUSES, FU_OPEN, FU_CLOSED, REASONS, OPEN_IN, HttpError,
  registerPatient, updatePatient, getPatient, listPatients, universalSearch,
  recordDailyVisit, deleteVisit, updateTreatment, decorateTreatment,
  listFollowups, getFollowup, updateFollowup, logWhatsApp, notifications,
  dailyRegister, dashboard, calendar, ensureProcedure, cleanMobile,
};
