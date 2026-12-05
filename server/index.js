'use strict';
const path = require('path');
const express = require('express');
const D = require('./db');
const { all, get, run, insert, audit, today } = D;
const A = require('./auth');
const S = require('./service');
const AN = require('./analytics');
const R = require('./reports');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// ---- security headers ----
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: 0, etag: true }));

// Diagnostics (no login, no secrets): /api/health shows the server runs; /api/health/db tests the database connection.
app.get('/api/health', (req, res) => res.json({ ok: true, node: process.version, has_database_url: !!process.env.DATABASE_URL, production: process.env.NODE_ENV === 'production', vercel: !!process.env.VERCEL }));
app.get('/api/health/db', async (req, res) => {
  try { const kind = await ensureReady(); const n = (await get('SELECT COUNT(*) AS n FROM patients')).n; res.json({ ok: true, database: kind, patients: n }); }
  catch (e) { res.status(500).json({ ok: false, error: String(e.message).replace(/postgres(ql)?:\/\/\S+/gi, '[hidden]') }); }
});
let readyPromise = null;
const ensureReady = () => (readyPromise = readyPromise || prepare().catch(e => { readyPromise = null; throw e; }));
app.use((req, res, next) => ensureReady().then(() => next(), e => {
  console.error('Startup failed:', e.message);
  res.status(500).json({ error: 'Server could not start: ' + e.message });
}));
app.use('/api', A.loadUser, A.csrfGuard);
const wrap = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);
const log = (req, action, entity, id, detail) => audit(req.user, action, entity, id, detail, req.ip);
const EXPORT_KEY = 'last_export';

// ---------- auth ----------
const api = express.Router();
api.post('/auth/login', wrap(A.login));
api.post('/auth/logout', wrap(async (req, res) => { if (req.user) log(req, 'logout'); await A.destroySession(req, res); res.json({ ok: true }); }));
api.get('/auth/me', (req, res) => res.json({ user: req.user || null }));
api.post('/auth/change-password', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  const { current, next } = req.body || {};
  const u = await get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!A.verifyPassword(String(current || ''), u.password_hash)) return res.status(400).json({ error: 'Current password is incorrect.' });
  const prob = A.passwordProblem(next); if (prob) return res.status(400).json({ error: prob });
  if (next === current) return res.status(400).json({ error: 'Choose a new password different from the current one.' });
  await run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', A.hashPassword(next), u.id);
  await run('DELETE FROM sessions WHERE user_id = ?', u.id);
  await A.createSession(res, req, u.id);
  log(req, 'password_changed', 'user', u.id);
  res.json({ ok: true });
}));

api.use(A.requireLogin);

api.get('/config', wrap(async (req, res) => {
  const s = await D.getSettings();
  res.json({
    today: today(), user: req.user, login_required: A.LOGIN_REQUIRED, perms: A.PERMS[req.user.role],
    settings: { clinic_name: s.clinic_name, wa_template: s.wa_template, wa_template_overdue: s.wa_template_overdue, reminder_days: s.reminder_days, clinic_phone: s.clinic_phone },
    procedures: await all('SELECT name, grp FROM procedures WHERE active = 1 ORDER BY id'),
    fu_statuses: S.FU_STATUSES, fu_open: S.FU_OPEN, reasons: S.REASONS,
  });
}));

// ---------- dashboard / notifications / calendar ----------
async function backupStatus() {
  const s = await D.getSettings(); const last = s[EXPORT_KEY] || null;
  const days = last ? Math.round((Date.parse(today()) - Date.parse(last)) / 86400000) : null;
  const patients = (await get('SELECT COUNT(*) AS n FROM patients')).n;
  return { last, days, patients, stale: patients > 0 && (days === null || days > 10) };
}
api.get('/dashboard', A.need('dashboard'), wrap(async (req, res) => res.json({ ...(await S.dashboard()), backup: await backupStatus() })));
api.get('/notifications', A.need('followups'), wrap(async (req, res) => res.json(await S.notifications())));
api.get('/calendar', A.need('followups'), wrap(async (req, res) => {
  const ws = D.weekStart(today());
  const from = D.isDate(req.query.from) ? req.query.from : D.addDays(ws, -7);
  const to = D.isDate(req.query.to) ? req.query.to : D.addDays(ws, 41);
  res.json(await S.calendar(from, to));
}));

// ---------- patients ----------
api.get('/patients', A.need('patients'), wrap(async (req, res) => res.json(await S.listPatients(req.query.q, req.query.limit))));
api.get('/search', A.need('search'), wrap(async (req, res) => res.json(await S.universalSearch(req.query.q))));
api.post('/patients', A.need('patients'), wrap(async (req, res) => {
  const p = await S.registerPatient(req.body || {}, req.user);
  log(req, 'patient_registered', 'patient', p.id, p.pid); res.json(p);
}));
api.get('/patients/:id', A.need('patients'), wrap(async (req, res) => {
  const d = await S.getPatient(+req.params.id); log(req, 'patient_viewed', 'patient', req.params.id); res.json(d);
}));
api.put('/patients/:id', A.need('patients'), wrap(async (req, res) => { await S.updatePatient(+req.params.id, req.body || {}); log(req, 'patient_updated', 'patient', req.params.id); res.json({ ok: true }); }));
api.delete('/patients/:id', A.need('admin'), wrap(async (req, res) => {
  const p = await get('SELECT pid FROM patients WHERE id = ?', +req.params.id);
  if (!p) return res.status(404).json({ error: 'Patient not found.' });
  await run('DELETE FROM patients WHERE id = ?', +req.params.id);
  log(req, 'patient_deleted', 'patient', req.params.id, p.pid); res.json({ ok: true });
}));
api.patch('/treatments/:id', A.need('patients'), wrap(async (req, res) => {
  const t = await S.updateTreatment(+req.params.id, req.body || {}); log(req, 'treatment_updated', 'treatment', req.params.id, t.status); res.json(t);
}));
api.get('/patients/:id/treatments', A.need('patients'), wrap(async (req, res) =>
  res.json(await Promise.all((await all('SELECT * FROM treatments WHERE patient_id = ? ORDER BY start_date DESC, id DESC', +req.params.id)).map(S.decorateTreatment)))));

// ---------- daily register ----------
api.get('/register', A.need('visits'), wrap(async (req, res) => res.json(await S.dailyRegister(D.isDate(req.query.date) ? req.query.date : today()))));
api.post('/visits', A.need('visits'), wrap(async (req, res) => {
  const r = await S.recordDailyVisit(req.body || {}, req.user); log(req, 'visit_recorded', 'visit', r.visit_id); res.json(r);
}));
api.delete('/visits/:id', A.need('delete'), wrap(async (req, res) => { await S.deleteVisit(+req.params.id); log(req, 'visit_deleted', 'visit', req.params.id); res.json({ ok: true }); }));

// ---------- procedures ----------
api.get('/procedures', A.need('visits'), wrap(async (req, res) => res.json(await all('SELECT * FROM procedures WHERE active = 1 ORDER BY id'))));
api.post('/procedures', A.need('visits'), wrap(async (req, res) => {
  const name = String((req.body || {}).name || '').trim().slice(0, 80);
  if (!name) return res.status(400).json({ error: 'Procedure name required.' });
  await S.ensureProcedure(name, 'Other'); res.json({ ok: true });
}));
api.get('/procedure-tracking', A.need('patients'), wrap(async (req, res) => {
  const w = [], p = [];
  if (req.query.status) { w.push('t.status = ?'); p.push(req.query.status); }
  if (req.query.procedure) { w.push('t.procedure = ?'); p.push(req.query.procedure); }
  if (req.query.q) { w.push('(pt.name LIKE ? OR pt.mobile LIKE ? OR pt.pid LIKE ?)'); const l = `%${req.query.q}%`; p.push(l, l, l); }
  if (D.isDate(req.query.from)) { w.push('t.start_date >= ?'); p.push(req.query.from); }
  if (D.isDate(req.query.to)) { w.push('t.start_date <= ?'); p.push(req.query.to); }
  const rows = await all(`SELECT t.*, pt.pid, pt.name AS patient_name, pt.mobile,
      (SELECT MAX(visit_date) FROM visits WHERE treatment_id = t.id AND visit_type='procedure') AS last_procedure_date,
      (SELECT COALESCE(SUM(amount),0) FROM visits WHERE treatment_id = t.id) AS paid,
      (SELECT MIN(scheduled_date) FROM followups WHERE treatment_id = t.id AND status IN (${S.OPEN_IN})) AS next_session
      FROM treatments t JOIN patients pt ON pt.id = t.patient_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
      ORDER BY (t.status = 'Ongoing') DESC, last_procedure_date DESC NULLS LAST LIMIT 500`, ...S.FU_OPEN, ...p);
  res.json(rows.map(r => ({ ...r, balance: r.package_amount > 0 ? Math.max(0, r.package_amount - r.paid) : 0 })));
}));

// ---------- follow-ups ----------
api.get('/followups', A.need('followups'), wrap(async (req, res) => res.json(await S.listFollowups(req.query))));
api.get('/followups/:id', A.need('followups'), wrap(async (req, res) => res.json(await S.getFollowup(+req.params.id))));
api.patch('/followups/:id', A.need('followups'), wrap(async (req, res) => {
  const f = await S.updateFollowup(+req.params.id, req.body || {}, req.user); log(req, 'followup_updated', 'followup', req.params.id, f.status); res.json(f);
}));
api.post('/followups/:id/whatsapp', A.need('followups'), wrap(async (req, res) => { await S.logWhatsApp(+req.params.id, req.user); res.json({ ok: true }); }));

// ---------- analytics ----------
api.get('/analytics/month', A.need('analytics'), wrap(async (req, res) => {
  const ym = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : today().slice(0, 7);
  res.json(await AN.compare(ym));
}));
api.get('/analytics/procedures', A.need('analytics'), wrap(async (req, res) =>
  res.json(await AN.procedureAnalysis(D.isDate(req.query.from) ? req.query.from : null, D.isDate(req.query.to) ? req.query.to : null, req.query.procedure || null))));

// ---------- reports & exports ----------
api.get('/reports/:type', A.need('reports'), wrap(async (req, res) => {
  const rep = await R.buildReport(req.params.type, req.query);
  if (!rep) return res.status(404).json({ error: 'Unknown report.' });
  const fmt = req.query.format || 'json';
  if (fmt === 'json') return res.json(rep);
  const base = `${req.params.type}-${today()}`;
  log(req, 'report_exported', 'report', req.params.type, `${fmt} ${JSON.stringify({ ...req.query, format: undefined })}`);
  if (fmt === 'xlsx') {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`); return res.end(await R.toXlsx(rep));
  }
  if (fmt === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${base}.pdf"`); return res.end(await R.toPdf(rep));
  }
  if (fmt === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`); return res.send(R.toCsv(rep));
  }
  res.status(400).json({ error: 'Unknown format.' });
}));

// ---------- admin: users, settings, backup/export, audit ----------
api.get('/admin/users', A.need('admin'), wrap(async (req, res) => res.json(await all('SELECT id, username, name, role, active, created_at FROM users ORDER BY id'))));
api.post('/admin/users', A.need('admin'), wrap(async (req, res) => {
  const { username, name, role, password } = req.body || {};
  if (!/^[a-zA-Z0-9._-]{3,30}$/.test(username || '')) return res.status(400).json({ error: 'Username: 3-30 letters/numbers.' });
  if (!name || !['admin', 'doctor', 'staff'].includes(role)) return res.status(400).json({ error: 'Name and a valid role are required.' });
  const prob = A.passwordProblem(password); if (prob) return res.status(400).json({ error: prob });
  if (await get('SELECT 1 FROM users WHERE lower(username) = lower(?)', username)) return res.status(409).json({ error: 'Username already exists.' });
  const id = await insert('INSERT INTO users (username, name, role, password_hash, must_change_password) VALUES (?,?,?,?,1)', username, String(name).slice(0, 80), role, A.hashPassword(password));
  log(req, 'user_created', 'user', id, `${username}/${role}`); res.json({ ok: true });
}));
api.patch('/admin/users/:id', A.need('admin'), wrap(async (req, res) => {
  const id = +req.params.id; const u = await get('SELECT * FROM users WHERE id = ?', id);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  const b = req.body || {};
  const role = b.role || u.role; const active = b.active === undefined ? u.active : (b.active ? 1 : 0);
  if (!['admin', 'doctor', 'staff'].includes(role)) return res.status(400).json({ error: 'Invalid role.' });
  const admins = (await get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?", id)).n;
  if (admins === 0 && (role !== 'admin' || !active)) return res.status(400).json({ error: 'At least one active admin is required.' });
  if (b.password) { const prob = A.passwordProblem(b.password); if (prob) return res.status(400).json({ error: prob });
    await run('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', A.hashPassword(b.password), id); }
  await run('UPDATE users SET role = ?, active = ?, name = ? WHERE id = ?', role, active, b.name ? String(b.name).slice(0, 80) : u.name, id);
  if (!active || b.password) await run('DELETE FROM sessions WHERE user_id = ?', id);
  log(req, 'user_updated', 'user', id, JSON.stringify({ role, active, pw: !!b.password })); res.json({ ok: true });
}));
api.put('/admin/settings', A.need('admin'), wrap(async (req, res) => {
  const allowed = ['clinic_name', 'clinic_phone', 'reminder_days', 'wa_template', 'wa_template_overdue'];
  const b = req.body || {};
  for (const k of allowed) if (typeof b[k] === 'string') {
    if (k === 'reminder_days' && !(/^\d+$/.test(b[k]) && +b[k] <= 60)) return res.status(400).json({ error: 'Reminder days must be 0-60.' });
    await D.setSetting(k, b[k].slice(0, 1000));
  }
  log(req, 'settings_updated', 'settings'); res.json({ ok: true });
}));
api.get('/admin/backup-status', A.need('admin'), wrap(async (req, res) => res.json({ ...(await backupStatus()), database: D.kind() })));
api.get('/admin/export/all', A.need('admin'), wrap(async (req, res) => {
  const tables = ['patients', 'treatments', 'visits', 'followups', 'followup_log'];
  log(req, 'full_export', 'export', null, req.query.format || 'xlsx');
  await D.setSetting(EXPORT_KEY, today());
  if (req.query.format === 'json') {
    const out = { exported_at: new Date().toISOString(), clinic: (await D.getSettings()).clinic_name };
    for (const t of tables) out[t] = await all(`SELECT * FROM ${t} ORDER BY id`);
    res.setHeader('Content-Disposition', `attachment; filename="clinic-full-backup-${today()}.json"`);
    return res.json(out);
  }
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  for (const t of tables) {
    const rows = await all(`SELECT * FROM ${t} ORDER BY id`); const ws = wb.addWorksheet(t);
    const cols = rows.length ? Object.keys(rows[0]) : ['(empty)'];
    ws.columns = cols.map(c => ({ header: c, key: c, width: 16 })); ws.getRow(1).font = { bold: true };
    rows.forEach(r => ws.addRow(r));
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="clinic-full-backup-${today()}.xlsx"`);
  res.end(Buffer.from(await wb.xlsx.writeBuffer()));
}));
api.post('/admin/clear-clinical-data', A.need('admin'), wrap(async (req, res) => {
  if ((req.body || {}).confirm !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm.' });
  await D.tx(async () => { await run('TRUNCATE followup_log, followups, visits, treatments, patients RESTART IDENTITY CASCADE'); });
  log(req, 'clinical_data_cleared', 'system'); res.json({ ok: true });
}));
api.get('/admin/audit', A.need('admin'), wrap(async (req, res) => res.json(await all('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200'))));

app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(path.join(__dirname, '..', 'public', 'index.html')) : next()));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err instanceof S.HttpError) return res.status(err.status).json({ error: err.message, duplicates: err.duplicates });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

async function ensureAdmin() {
  if ((await get('SELECT COUNT(*) AS n FROM users')).n) return;
  const pw = process.env.ADMIN_PASSWORD || 'ChangeMe@123';
  await run("INSERT INTO users (username, name, role, password_hash, must_change_password) VALUES ('admin','Clinic Admin','admin',?,1)", A.hashPassword(pw));
}

async function prepare() { // connect + create tables + first admin (also used by the Vercel entry)
  const kind = await D.init();
  await ensureAdmin();
  return kind;
}
async function start(port = process.env.PORT || 3000) {
  const kind = await ensureReady();
  return new Promise(resolve => {
    const srv = app.listen(port, () => { console.log(`Clinic follow-up app on http://localhost:${srv.address().port} · database: ${kind} · clinic date ${today()}`); resolve(srv); });
  });
}
if (require.main === module) start().catch(e => { console.error('Startup failed:', e.message); process.exit(1); });
// Export the Express app itself (what Vercel expects) and attach helpers for local start / tests.
app.app = app; app.start = start; app.prepare = prepare;
module.exports = app;
