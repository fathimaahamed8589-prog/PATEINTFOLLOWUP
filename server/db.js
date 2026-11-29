'use strict';
// Persistent database layer (SQLite, WAL mode) + date helpers + automatic backups.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const BACKUP_DIR = process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups');
const BACKUP_KEEP = parseInt(process.env.BACKUP_KEEP || '30', 10);
const TZ = process.env.CLINIC_TZ || 'Asia/Kolkata';
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'clinic.db');
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

// ---------- date helpers (all dates are 'YYYY-MM-DD' in clinic timezone) ----------
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)); }
function monthRange(ym) { // 'YYYY-MM' -> [start, endExclusive]
  const [y, m] = ym.split('-').map(Number);
  const start = `${ym}-01`;
  const end = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  return [start, end];
}
function prevMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}
function weekStart(iso) { // Monday
  const [y, m, d] = iso.split('-').map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return addDays(iso, -dow);
}

// ---------- schema ----------
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','doctor','staff')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS procedures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  grp TEXT NOT NULL DEFAULT 'Other',
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pid TEXT UNIQUE,
  name TEXT NOT NULL,
  age INTEGER,
  gender TEXT,
  mobile TEXT NOT NULL,
  first_visit_date TEXT NOT NULL,
  diagnosis TEXT,
  notes TEXT,
  consent INTEGER NOT NULL DEFAULT 0,
  consent_date TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_patients_mobile ON patients(mobile);
CREATE INDEX IF NOT EXISTS idx_patients_name ON patients(name COLLATE NOCASE);

-- one row per procedure course (a patient may have many)
CREATE TABLE IF NOT EXISTS treatments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  procedure TEXT NOT NULL,
  diagnosis TEXT,
  start_date TEXT NOT NULL,
  planned_sessions INTEGER NOT NULL DEFAULT 1,
  completed_sessions INTEGER NOT NULL DEFAULT 0,
  package_amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Ongoing' CHECK (status IN ('Ongoing','Completed','Discontinued')),
  status_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_treat_patient ON treatments(patient_id);

-- every clinic visit (the daily register is a view over this table)
CREATE TABLE IF NOT EXISTS visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  treatment_id INTEGER REFERENCES treatments(id) ON DELETE SET NULL,
  visit_date TEXT NOT NULL,
  is_new INTEGER NOT NULL DEFAULT 0,
  visit_type TEXT NOT NULL CHECK (visit_type IN ('procedure','consultation','followup')),
  procedure TEXT,
  session_no INTEGER,
  amount REAL NOT NULL DEFAULT 0,
  payment_mode TEXT CHECK (payment_mode IN ('Cash','UPI','Card') OR payment_mode IS NULL),
  next_visit_date TEXT,
  remarks TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_visits_date ON visits(visit_date);
CREATE INDEX IF NOT EXISTS idx_visits_patient ON visits(patient_id);
CREATE INDEX IF NOT EXISTS idx_visits_treat ON visits(treatment_id);

CREATE TABLE IF NOT EXISTS followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  treatment_id INTEGER REFERENCES treatments(id) ON DELETE SET NULL,
  visit_id INTEGER REFERENCES visits(id) ON DELETE SET NULL,
  procedure TEXT,
  session_no INTEGER,
  amount REAL NOT NULL DEFAULT 0,
  procedure_date TEXT,
  scheduled_date TEXT NOT NULL,
  reminder_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending',
  contacted_on TEXT,
  reason TEXT,
  reason_text TEXT,
  expected_return TEXT,
  remarks TEXT,
  completed_on TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fu_sched ON followups(scheduled_date);
CREATE INDEX IF NOT EXISTS idx_fu_patient ON followups(patient_id);

-- complete follow-up history (every contact attempt / status change)
CREATE TABLE IF NOT EXISTS followup_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  followup_id INTEGER NOT NULL REFERENCES followups(id) ON DELETE CASCADE,
  patient_id INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  on_date TEXT,
  status TEXT,
  reason TEXT,
  expected_return TEXT,
  remarks TEXT,
  channel TEXT,
  user_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_fulog_patient ON followup_log(patient_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  user_id INTEGER,
  username TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  detail TEXT,
  ip TEXT
);
`);

const DEFAULT_PROCEDURES = [
  ['CO2 Laser', 'CO2 Laser'], ['ND:YAG Laser', 'ND:YAG Laser'], ['Radiofrequency Cautery', 'Other'],
  ['PRP for Hair', 'PRP/GFC'], ['GFC for Hair', 'PRP/GFC'], ['MNRF', 'MNRF'], ['Chemical Peel', 'Chemical Peels'],
  ['Skin Brightening Treatment', 'Other'], ['Wart Removal', 'Other'], ['Skin Tag Removal', 'Other'],
  ['Mole / Nevus Removal', 'Other'], ['Scar Revision', 'Other'],
];
const insProc = db.prepare('INSERT OR IGNORE INTO procedures (name, grp) VALUES (?, ?)');
for (const [n, g] of DEFAULT_PROCEDURES) insProc.run(n, g);

const DEFAULT_SETTINGS = {
  clinic_name: 'Skin & Cosmetology Clinic',
  clinic_phone: '',
  reminder_days: '7',
  wa_template:
    'Hello {name}, this is {clinic}. Your next {procedure} session is due on {date}. ' +
    'Please reply to confirm a convenient time. Thank you!',
  wa_template_overdue:
    'Hello {name}, this is {clinic}. We noticed your {procedure} follow-up (due {date}) is pending. ' +
    'Please let us know when you can visit so we can plan your next session. Thank you!',
};
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(k, v);
}
function getSettings() {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) out[r.key] = r.value;
  return out;
}
function reminderDays() {
  const n = parseInt(getSettings().reminder_days, 10);
  return Number.isFinite(n) && n >= 0 && n <= 60 ? n : 7;
}

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

function audit(user, action, entity, entityId, detail, ip) {
  db.prepare('INSERT INTO audit_log (user_id, username, action, entity, entity_id, detail, ip) VALUES (?,?,?,?,?,?,?)')
    .run(user ? user.id : null, user ? user.username : null, action, entity || null, entityId != null ? String(entityId) : null, detail || null, ip || null);
}

// ---------- automatic backups ----------
function backupNow(tag) {
  const stamp = `${today()}-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`;
  const file = path.join(BACKUP_DIR, `clinic-${tag || 'auto'}-${stamp}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  pruneBackups();
  return file;
}
function listBackups() {
  return fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.db')).map(f => {
    const st = fs.statSync(path.join(BACKUP_DIR, f));
    return { file: f, size: st.size, modified: st.mtime.toISOString() };
  }).sort((a, b) => b.modified.localeCompare(a.modified));
}
function pruneBackups() {
  const all = listBackups();
  for (const b of all.slice(BACKUP_KEEP)) { try { fs.unlinkSync(path.join(BACKUP_DIR, b.file)); } catch (_) { /* ignore */ } }
}
function ensureDailyBackup() {
  const t = today();
  const has = listBackups().some(b => b.file.startsWith(`clinic-auto-${t}-`));
  if (!has) { try { backupNow('auto'); } catch (e) { console.error('Backup failed:', e.message); } }
}
function startBackupScheduler() {
  ensureDailyBackup();
  const timer = setInterval(ensureDailyBackup, 60 * 60 * 1000);
  timer.unref();
}

module.exports = {
  db, tx, audit, today, addDays, isDate, monthRange, prevMonth, weekStart,
  getSettings, reminderDays, backupNow, listBackups, startBackupScheduler,
  BACKUP_DIR, DB_FILE, TZ,
};
