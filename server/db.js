'use strict';
// Database layer: PostgreSQL.
//  • Production / hosted: DATABASE_URL (e.g. Neon) -> `pg` connection pool.
//  • Local development & tests (no DATABASE_URL): PGlite = a real Postgres engine running in-process (data in DATA_DIR/pgdata).
// Dates are stored as 'YYYY-MM-DD' text (clinic timezone) so the same SQL works everywhere.
const { AsyncLocalStorage } = require('async_hooks');
const fs = require('fs');
const path = require('path');

const TZ = process.env.CLINIC_TZ || 'Asia/Kolkata';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DATABASE_URL = process.env.DATABASE_URL || '';
const IS_PROD = process.env.NODE_ENV === 'production';
const als = new AsyncLocalStorage();

let pool = null, lite = null, liteLock = Promise.resolve();

async function connect() {
  if (DATABASE_URL) {
    const { Pool, types } = require('pg');
    types.setTypeParser(20, v => parseInt(v, 10));   // bigint (COUNT/SUM) -> number
    types.setTypeParser(1700, v => parseFloat(v));    // numeric -> number
    pool = new Pool({ connectionString: DATABASE_URL, max: parseInt(process.env.PG_POOL_MAX || (process.env.VERCEL ? '1' : '5'), 10), idleTimeoutMillis: 30000, connectionTimeoutMillis: 20000,
      ssl: /sslmode=disable|localhost|127\.0\.0\.1/.test(DATABASE_URL) ? false : { rejectUnauthorized: false } });
    pool.on('error', e => console.error('Database pool error:', e.message));
    await pool.query('SELECT 1');
    return 'postgres';
  }
  if (IS_PROD) {
    throw new Error('DATABASE_URL is not set. In production the app needs a hosted Postgres database (e.g. Neon) so patient data is never lost. Add DATABASE_URL in your hosting settings.');
  }
  const { PGlite } = require('@electric-sql/pglite');
  const dir = process.env.PGLITE_MEMORY === '1' ? undefined : path.join(DATA_DIR, 'pgdata');
  if (dir) fs.mkdirSync(DATA_DIR, { recursive: true });
  lite = new PGlite(dir, { parsers: { 20: v => parseInt(v, 10), 1700: v => parseFloat(v) } });
  await lite.waitReady;
  return 'pglite (local development database)';
}

// SQL written with ? placeholders and LIKE; translate to Postgres ($n, case-insensitive ILIKE)
const translate = sql => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`).replace(/\bLIKE\b/g, 'ILIKE'); };
const clean = p => p.map(v => (v === undefined ? null : v));

async function query(sql, params = []) {
  const text = translate(sql), args = clean(params), store = als.getStore();
  if (pool) { const r = await (store && store.client ? store.client : pool).query(text, args); return { rows: r.rows, count: r.rowCount }; }
  if (!store) await liteLock;
  const r = await lite.query(text, args);
  return { rows: r.rows, count: r.affectedRows ?? 0 };
}
const all = async (sql, ...p) => (await query(sql, p)).rows;
const get = async (sql, ...p) => (await query(sql, p)).rows[0];
const run = async (sql, ...p) => ({ changes: (await query(sql, p)).count });
const insert = async (sql, ...p) => (await query(`${sql} RETURNING id`, p)).rows[0].id;

// Transaction: every query made inside fn (even in nested helper functions) uses the same connection.
async function tx(fn) {
  if (als.getStore()) return fn(); // already inside a transaction
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const r = await als.run({ client }, fn);
      await client.query('COMMIT'); return r;
    } catch (e) { try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ } throw e; }
    finally { client.release(); }
  }
  const prev = liteLock; let release; liteLock = new Promise(r => { release = r; });
  await prev;
  try {
    await lite.query('BEGIN');
    const r = await als.run({ lite: true }, fn);
    await lite.query('COMMIT'); return r;
  } catch (e) { try { await lite.query('ROLLBACK'); } catch (_) { /* ignore */ } throw e; }
  finally { release(); }
}

// ---------- date helpers ----------
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function addDays(iso, n) { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)); }
function monthRange(ym) { const [y, m] = ym.split('-').map(Number); return [`${ym}-01`, new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10)]; }
function prevMonth(ym) { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); }
function weekStart(iso) { const [y, m, d] = iso.split('-').map(Number); return addDays(iso, -((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7)); }

// ---------- schema ----------
const NOW = "(to_char(now() at time zone 'utc','YYYY-MM-DD HH24:MI:SS'))";
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, username TEXT NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','doctor','staff')), password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE UNIQUE INDEX IF NOT EXISTS users_username_ci ON users (lower(username));
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, ip TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS procedures (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, grp TEXT NOT NULL DEFAULT 'Other', active INTEGER NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS procedures_name_ci ON procedures (lower(name));
CREATE TABLE IF NOT EXISTS patients (
  id SERIAL PRIMARY KEY, pid TEXT UNIQUE, name TEXT NOT NULL, age INTEGER, gender TEXT, mobile TEXT NOT NULL,
  first_visit_date TEXT NOT NULL, diagnosis TEXT, notes TEXT, consent INTEGER NOT NULL DEFAULT 0, consent_date TEXT,
  created_by INTEGER, created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE INDEX IF NOT EXISTS idx_patients_mobile ON patients(mobile);
CREATE INDEX IF NOT EXISTS idx_patients_name ON patients(lower(name));
CREATE TABLE IF NOT EXISTS treatments (
  id SERIAL PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  procedure TEXT NOT NULL, diagnosis TEXT, start_date TEXT NOT NULL,
  planned_sessions INTEGER NOT NULL DEFAULT 1, completed_sessions INTEGER NOT NULL DEFAULT 0,
  package_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Ongoing' CHECK (status IN ('Ongoing','Completed','Discontinued')),
  status_date TEXT, notes TEXT, created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE INDEX IF NOT EXISTS idx_treat_patient ON treatments(patient_id);
CREATE TABLE IF NOT EXISTS visits (
  id SERIAL PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  treatment_id INTEGER REFERENCES treatments(id) ON DELETE SET NULL, visit_date TEXT NOT NULL,
  is_new INTEGER NOT NULL DEFAULT 0, visit_type TEXT NOT NULL CHECK (visit_type IN ('procedure','consultation','followup')),
  procedure TEXT, session_no INTEGER, amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  payment_mode TEXT CHECK (payment_mode IN ('Cash','UPI','Card') OR payment_mode IS NULL),
  next_visit_date TEXT, remarks TEXT, created_by INTEGER, created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE INDEX IF NOT EXISTS idx_visits_date ON visits(visit_date);
CREATE INDEX IF NOT EXISTS idx_visits_patient ON visits(patient_id);
CREATE INDEX IF NOT EXISTS idx_visits_treat ON visits(treatment_id);
CREATE TABLE IF NOT EXISTS followups (
  id SERIAL PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  treatment_id INTEGER REFERENCES treatments(id) ON DELETE SET NULL, visit_id INTEGER REFERENCES visits(id) ON DELETE SET NULL,
  procedure TEXT, session_no INTEGER, amount DOUBLE PRECISION NOT NULL DEFAULT 0, procedure_date TEXT,
  scheduled_date TEXT NOT NULL, reminder_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pending',
  contacted_on TEXT, reason TEXT, reason_text TEXT, expected_return TEXT, remarks TEXT, completed_on TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW});
CREATE INDEX IF NOT EXISTS idx_fu_sched ON followups(scheduled_date);
CREATE INDEX IF NOT EXISTS idx_fu_patient ON followups(patient_id);
CREATE TABLE IF NOT EXISTS followup_log (
  id SERIAL PRIMARY KEY, followup_id INTEGER NOT NULL REFERENCES followups(id) ON DELETE CASCADE, patient_id INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT ${NOW}, on_date TEXT, status TEXT, reason TEXT, expected_return TEXT, remarks TEXT, channel TEXT, user_id INTEGER);
CREATE INDEX IF NOT EXISTS idx_fulog_patient ON followup_log(patient_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY, at TEXT NOT NULL DEFAULT ${NOW}, user_id INTEGER, username TEXT, action TEXT NOT NULL,
  entity TEXT, entity_id TEXT, detail TEXT, ip TEXT);
`;

const DEFAULT_PROCEDURES = [
  ['CO2 Laser', 'CO2 Laser'], ['ND:YAG Laser', 'ND:YAG Laser'], ['Radiofrequency Cautery', 'Other'],
  ['PRP for Hair', 'PRP/GFC'], ['GFC for Hair', 'PRP/GFC'], ['MNRF', 'MNRF'], ['Chemical Peel', 'Chemical Peels'],
  ['Skin Brightening Treatment', 'Other'], ['Wart Removal', 'Other'], ['Skin Tag Removal', 'Other'],
  ['Mole / Nevus Removal', 'Other'], ['Scar Revision', 'Other'],
];
const DEFAULT_SETTINGS = {
  clinic_name: 'Skin & Cosmetology Clinic', clinic_phone: '', reminder_days: '7',
  wa_template: 'Hello {name}, this is {clinic}. Your next {procedure} session is due on {date}. Please reply to confirm a convenient time. Thank you!',
  wa_template_overdue: 'Hello {name}, this is {clinic}. We noticed your {procedure} follow-up (due {date}) is pending. Please let us know when you can visit so we can plan your next session. Thank you!',
};

let kind = '';
async function init() {
  kind = await connect();
  await (pool ? pool.query(SCHEMA) : lite.exec(SCHEMA));
  for (const [n, g] of DEFAULT_PROCEDURES) await run('INSERT INTO procedures (name, grp) VALUES (?, ?) ON CONFLICT DO NOTHING', n, g);
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) await run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO NOTHING', k, v);
  return kind;
}

async function getSettings() { const o = {}; for (const r of await all('SELECT key, value FROM settings')) o[r.key] = r.value; return o; }
async function setSetting(k, v) { await run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', k, String(v)); }
async function reminderDays() { const n = parseInt((await getSettings()).reminder_days, 10); return Number.isFinite(n) && n >= 0 && n <= 60 ? n : 7; }

function audit(user, action, entity, entityId, detail, ip) {
  return run('INSERT INTO audit_log (user_id, username, action, entity, entity_id, detail, ip) VALUES (?,?,?,?,?,?,?)',
    user ? user.id : null, user ? user.username : null, action, entity || null, entityId != null ? String(entityId) : null, detail || null, ip || null)
    .catch(e => console.error('audit failed:', e.message));
}
async function close() { if (pool) await pool.end(); if (lite) await lite.close(); }

module.exports = { init, query, all, get, run, insert, tx, audit, today, addDays, isDate, monthRange, prevMonth, weekStart,
  getSettings, setSetting, reminderDays, close, TZ, DATA_DIR, kind: () => kind };
