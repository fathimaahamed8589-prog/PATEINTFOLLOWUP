'use strict';
// Secure login: scrypt password hashes, server-side sessions (HttpOnly/SameSite cookie),
// role-based access control, brute-force throttling, audit logging.
const crypto = require('crypto');
const { get, run, audit } = require('./db');

const COOKIE = 'cf_session';
const LOGIN_REQUIRED = process.env.REQUIRE_LOGIN === 'true'; // default: no login screen
const IDLE_MS = 12 * 60 * 60 * 1000;      // sliding 12h
const ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const h = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(hashHex, 'hex');
  return h.length === expected.length && crypto.timingSafeEqual(h, expected);
}
function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain letters and numbers.';
  return null;
}
const sha = t => crypto.createHash('sha256').update(t).digest('hex');

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

async function createSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  await run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip) VALUES (?,?,?,?,?)', sha(token), userId, now, now + IDLE_MS, req.ip);
  setCookie(res, req, token, IDLE_MS);
}
function setCookie(res, req, value, maxAgeMs) {
  const secure = req.secure || process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie',
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure ? '; Secure' : ''}`);
}
async function destroySession(req, res) {
  const t = parseCookies(req)[COOKIE];
  if (t) await run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
  setCookie(res, req, '', 0);
}

// Attach req.user when a valid session exists.
let openAdmin = null, openAdminAt = 0;
async function loadUser(req, res, next) {
  try {
    const t = parseCookies(req)[COOKIE];
    if (t) {
      const row = await get(`SELECT s.token_hash, s.created_at, s.expires_at, u.id, u.username, u.name, u.role, u.must_change_password, u.active
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, sha(t));
      const now = Date.now();
      if (row && row.active && row.expires_at > now && now - row.created_at < ABSOLUTE_MS) {
        req.user = { id: row.id, username: row.username, name: row.name, role: row.role, must_change_password: !!row.must_change_password };
        await run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', now + IDLE_MS, row.token_hash);
      } else if (row) await run('DELETE FROM sessions WHERE token_hash = ?', row.token_hash);
    }
    if (!req.user && !LOGIN_REQUIRED) { // open mode: everyone acts as the clinic admin
      if (!openAdmin || Date.now() - openAdminAt > 60000) {
        openAdmin = await get("SELECT id, username, name, role FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1"); openAdminAt = Date.now();
      }
      if (openAdmin) req.user = { ...openAdmin, must_change_password: false };
    }
    next();
  } catch (e) { next(e); }
}
function requireLogin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.must_change_password && !req.path.startsWith('/auth/')) {
    return res.status(403).json({ error: 'Please change your password first.', code: 'MUST_CHANGE_PASSWORD' });
  }
  next();
}

// Role permissions
const PERMS = {
  staff:  ['patients', 'visits', 'followups', 'dashboard', 'search'],
  doctor: ['patients', 'visits', 'followups', 'dashboard', 'search', 'analytics', 'reports', 'delete', 'procedures'],
  admin:  ['patients', 'visits', 'followups', 'dashboard', 'search', 'analytics', 'reports', 'delete', 'procedures', 'admin'],
};
const can = (user, perm) => !!user && (PERMS[user.role] || []).includes(perm);
const need = perm => (req, res, next) => can(req.user, perm) ? next() : res.status(403).json({ error: 'Your role does not allow this.' });

// CSRF: SameSite=Strict cookie + required custom header on every state-changing request.
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'clinic') return res.status(403).json({ error: 'Bad request origin.' });
  next();
}

// Login throttling (per IP+username): 6 failures / 15 minutes
const fails = new Map();
function throttled(key) {
  const rec = fails.get(key);
  if (!rec) return false;
  if (Date.now() - rec.first > 15 * 60 * 1000) { fails.delete(key); return false; }
  return rec.n >= 6;
}
function noteFail(key) {
  const rec = fails.get(key);
  if (!rec || Date.now() - rec.first > 15 * 60 * 1000) fails.set(key, { n: 1, first: Date.now() });
  else rec.n++;
}

async function login(req, res) {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') return res.status(400).json({ error: 'Username and password required.' });
  const key = `${req.ip}|${username.toLowerCase()}`;
  if (throttled(key)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
  const u = await get('SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1', username);
  // constant-ish work even for unknown user
  const ok = u ? verifyPassword(password, u.password_hash) : (verifyPassword(password, 'scrypt$00$00'), false);
  if (!ok) { noteFail(key); audit(null, 'login_failed', 'user', username, null, req.ip); return res.status(401).json({ error: 'Incorrect username or password.' }); }
  fails.delete(key);
  await createSession(res, req, u.id);
  audit(u, 'login', 'user', u.id, null, req.ip);
  res.json({ ok: true });
}

module.exports = {
  hashPassword, verifyPassword, passwordProblem, loadUser, requireLogin, need, can, csrfGuard,
  login, LOGIN_REQUIRED, destroySession, createSession, PERMS, parseCookies, COOKIE,
};
