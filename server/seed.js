'use strict';
// Realistic SAMPLE data (fictional people) so the app can be tested straight away.
// Runs only when the database has no patients and SEED_DEMO is not "false".
const { db, today, addDays } = require('./db');
const S = require('./service');
const { hashPassword } = require('./auth');

let seed = 12345;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = a => a[Math.floor(rnd() * a.length)];

const PRICE = { 'CO2 Laser': 3500, 'ND:YAG Laser': 2500, 'PRP for Hair': 4000, 'GFC for Hair': 3500, 'MNRF': 4500, 'Chemical Peel': 1800,
  'Skin Brightening Treatment': 2200, 'Wart Removal': 1500, 'Skin Tag Removal': 1200, 'Mole / Nevus Removal': 2000, 'Scar Revision': 3000, 'Radiofrequency Cautery': 1500 };
const DX = { 'CO2 Laser': 'Acne scars', 'ND:YAG Laser': 'Unwanted hair / pigmentation', 'PRP for Hair': 'Androgenetic alopecia', 'GFC for Hair': 'Hair thinning (telogen effluvium)',
  'MNRF': 'Post-acne scarring', 'Chemical Peel': 'Acne with post-inflammatory hyperpigmentation', 'Skin Brightening Treatment': 'Melasma / dull skin', 'Wart Removal': 'Viral warts',
  'Skin Tag Removal': 'Acrochordons (skin tags)', 'Mole / Nevus Removal': 'Benign melanocytic nevus', 'Scar Revision': 'Hypertrophic scar', 'Radiofrequency Cautery': 'Seborrheic keratosis' };

// [name, age, gender, procedure, planned, done, interval(days), lastAgo(days since last session), behaviour]
const PEOPLE = [
  ['Priya Sharma', 29, 'Female', 'PRP for Hair', 6, 3, 30, 23, 'planning'],
  ['Anjali Menon', 34, 'Female', 'CO2 Laser', 4, 2, 28, 14, 'pending'],
  ['Rahul Verma', 27, 'Male', 'GFC for Hair', 6, 4, 21, 21, 'pending'],
  ['Sneha Iyer', 31, 'Female', 'MNRF', 4, 2, 30, 36, 'unreachable'],
  ['Mohammed Faisal', 42, 'Male', 'PRP for Hair', 6, 5, 30, 40, 'noreturn'],
  ['Kavya Reddy', 24, 'Female', 'Chemical Peel', 6, 3, 14, 10, 'confirmed'],
  ['Deepak Nair', 38, 'Male', 'ND:YAG Laser', 8, 5, 30, 33, 'postponed'],
  ['Lakshmi Narayanan', 52, 'Female', 'Wart Removal', 1, 1, 15, 9, 'pending'],
  ['Ayesha Khan', 26, 'Female', 'Skin Brightening Treatment', 6, 3, 14, 6, 'pending'],
  ['Suresh Kumar', 45, 'Male', 'Skin Tag Removal', 1, 1, 14, 4, 'pending'],
  ['Pooja Patel', 33, 'Female', 'CO2 Laser', 4, 3, 28, 28, 'planning'],
  ['Arjun Singh', 22, 'Male', 'Chemical Peel', 6, 2, 14, 3, 'pending'],
  ['Divya Krishnan', 28, 'Female', 'PRP for Hair', 6, 2, 30, 31, 'notint'],
  ['Imran Sheikh', 36, 'Male', 'ND:YAG Laser', 6, 3, 30, 12, 'pending'],
  ['Meera Joshi', 41, 'Female', 'Scar Revision', 3, 1, 45, 20, 'pending'],
  ['Vikram Rao', 30, 'Male', 'GFC for Hair', 6, 6, 21, 30, 'completed'],
  ['Nisha Gupta', 25, 'Female', 'MNRF', 4, 1, 30, 29, 'pending'],
  ['Harish Babu', 55, 'Male', 'Mole / Nevus Removal', 1, 1, 10, 45, 'noreturn2'],
  ['Shalini Das', 35, 'Female', 'CO2 Laser', 3, 2, 30, 15, 'confirmed'],
  ['Rekha Pillai', 48, 'Female', 'Chemical Peel', 4, 2, 21, 17, 'pending'],
  ['Aditya Mehta', 23, 'Male', 'Chemical Peel', 6, 4, 14, 8, 'pending'],
  ['Fatima Begum', 39, 'Female', 'Skin Brightening Treatment', 6, 2, 21, 25, 'unreachable'],
  ['Karthik Subramanian', 32, 'Male', 'PRP for Hair', 6, 3, 30, 5, 'pending'],
  ['Sunita Rao', 44, 'Female', 'Radiofrequency Cautery', 1, 1, 14, 2, 'pending'],
  ['Tanvi Desai', 27, 'Female', 'ND:YAG Laser', 6, 2, 30, 27, 'planning'],
  ['Naveen Chandra', 37, 'Male', 'MNRF', 4, 3, 30, 0, 'pending'],
  ['Bhavna Kapoor', 30, 'Female', 'Chemical Peel', 6, 5, 14, 0, 'pending'],
  ['Gopal Krishna', 58, 'Male', 'Wart Removal', 2, 1, 14, 0, 'pending'],
];
const CONSULT_ONLY = [
  ['Rohini Thomas', 36, 'Female', 'Hair fall evaluation', 3],
  ['Sanjay Malhotra', 40, 'Male', 'Fungal infection (tinea)', 12],
  ['Neha Bansal', 21, 'Female', 'Acne vulgaris', 0],
  ['Yusuf Ali', 50, 'Male', 'Psoriasis review', 0],
];

function seedIfEmpty() {
  if (process.env.SEED_DEMO === 'false') return;
  // Load the sample data only once, ever — so clearing it is permanent (restarts/redeploys won't bring it back).
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'demo_seeded'").get()) return;
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('demo_seeded', ?)").run(today());
  if (db.prepare('SELECT COUNT(*) n FROM patients').get().n > 0) return;
  const t = today();
  const admin = db.prepare("SELECT id, username FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
  const user = { id: admin.id, username: admin.username };
  for (const [u, n, r] of [['doctor', 'Dr. Demo Doctor', 'doctor'], ['reception', 'Demo Receptionist', 'staff']]) {
    if (!db.prepare('SELECT 1 FROM users WHERE username = ?').get(u)) {
      db.prepare('INSERT INTO users (username, name, role, password_hash, must_change_password) VALUES (?,?,?,?,1)').run(u, n, r, hashPassword('Demo@12345'));
    }
  }
  const mode = () => pick(['Cash', 'UPI', 'UPI', 'Card']);
  let mobileBase = 9840010000;
  const lastFollowup = pid => db.prepare('SELECT id FROM followups WHERE patient_id = ? ORDER BY id DESC LIMIT 1').get(pid);

  for (const [name, age, gender, proc, planned, done, interval, lastAgo, behaviour] of PEOPLE) {
    const price = PRICE[proc];
    const last = addDays(t, -lastAgo);
    const dates = Array.from({ length: done }, (_, i) => addDays(last, -(done - 1 - i) * interval));
    const finished = done >= planned;
    const nextAfter = k => (k < done - 1 ? dates[k + 1] : finished ? null : addDays(dates[k], interval));
    const mobile = String(mobileBase += 37 + Math.floor(rnd() * 90));
    const p = S.registerPatient({
      name, age, gender, mobile, first_visit_date: dates[0], diagnosis: DX[proc], consent: true,
      procedure: proc, procedure_date: dates[0], planned_sessions: planned, sessions_completed: 1,
      amount_collected: price, payment_mode: mode(), package_amount: price * planned, next_visit_date: nextAfter(0),
      notes: pick(['Advised sun protection.', 'Patch test done, no reaction.', 'Counselled about expected results.', 'Post-procedure care explained.', '']),
    }, user);
    const treatment_id = db.prepare('SELECT id FROM treatments WHERE patient_id = ?').get(p.id).id;
    let fuId = lastFollowup(p.id)?.id;
    for (let k = 1; k < done; k++) {
      // contact attempt before the patient returned (builds follow-up history)
      if (fuId && rnd() < 0.55 && dates[k] > addDays(dates[k - 1], 3)) {
        S.updateFollowup(fuId, { status: 'Contacted – Appointment Confirmed', contacted_on: addDays(dates[k], -pick([2, 3, 4])), remarks: 'Called — confirmed the appointment.' }, user);
      }
      const r = S.recordDailyVisit({
        patient_id: p.id, treatment_id, visit_date: dates[k], visit_type: 'procedure', session_no: k + 1,
        amount: price, payment_mode: mode(), next_visit_date: nextAfter(k),
        remarks: pick(['Tolerated well.', 'Mild erythema, settled.', 'Good response.', '', 'Improvement noted.']),
      }, user);
      fuId = r.followup_id;
    }
    // final open follow-up behaviour
    if (fuId) {
      const set = b => S.updateFollowup(fuId, { contacted_on: addDays(t, -Math.min(lastAgo, 2)), ...b }, user);
      const f = db.prepare('SELECT * FROM followups WHERE id = ?').get(fuId);
      if (behaviour === 'planning') set({ status: 'Contacted – Planning to Visit', remarks: 'Will come after weekend.', expected_return: f.scheduled_date });
      else if (behaviour === 'confirmed') set({ status: 'Contacted – Appointment Confirmed', remarks: 'Confirmed on call.' });
      else if (behaviour === 'unreachable') set({ status: 'Unable to Reach', remarks: 'Phone switched off, 2 attempts.' });
      else if (behaviour === 'postponed') set({ status: 'Contacted – Planning to Visit', reason: 'Busy schedule', expected_return: addDays(t, 12), remarks: 'Travelling for work; will return next month.' });
      else if (behaviour === 'noreturn') set({ status: 'Patient Did Not Return', reason: 'Financial constraints', remarks: 'Wants to pause the course.' });
      else if (behaviour === 'noreturn2') set({ status: 'Patient Did Not Return', reason: 'Other', reason_text: 'Relocated abroad for work' });
      else if (behaviour === 'notint') set({ status: 'Contacted – Not Interested', reason: 'No improvement', remarks: 'Not satisfied with hair regrowth so far.' });
      if (['noreturn', 'noreturn2', 'notint'].includes(behaviour)) {
        db.prepare("UPDATE treatments SET status = 'Discontinued', status_date = ? WHERE id = ? AND status = 'Ongoing'").run(addDays(t, -Math.min(lastAgo, 6)), treatment_id);
      }
    }
  }

  for (const [name, age, gender, dx, ago] of CONSULT_ONLY) {
    const mobile = String(mobileBase += 53);
    S.registerPatient({ name, age, gender, mobile, first_visit_date: addDays(t, -ago), diagnosis: dx, consent: true, amount_collected: 500, payment_mode: mode(),
      next_visit_date: ago > 0 ? addDays(t, 14 - ago) : addDays(t, 14), notes: 'Consultation — medical management advised.' }, user);
  }

  // a few additional older months of activity so month-to-month comparison has data
  for (let i = 0; i < 14; i++) {
    const ago = 35 + Math.floor(rnd() * 40);
    const proc = pick(['CO2 Laser', 'ND:YAG Laser', 'PRP for Hair', 'GFC for Hair', 'MNRF', 'Chemical Peel', 'Skin Brightening Treatment']);
    const d = addDays(t, -ago);
    const mobile = String(mobileBase += 29);
    const names = ['Aarti Nambiar', 'Rohit Jain', 'Swati Kulkarni', 'Manoj Pillai', 'Zainab Hussain', 'Gautham Raj', 'Ishita Roy', 'Prakash Shetty', 'Anita Dsouza', 'Varun Bhat', 'Leela Ramesh', 'Sandeep Gill', 'Hema Latha', 'Omar Farooq'];
    const p = S.registerPatient({ name: names[i], age: 20 + Math.floor(rnd() * 35), gender: i % 3 === 0 ? 'Male' : 'Female', mobile, first_visit_date: d, diagnosis: DX[proc], consent: true,
      procedure: proc, procedure_date: d, planned_sessions: 4, sessions_completed: 1, amount_collected: PRICE[proc], payment_mode: mode(), package_amount: PRICE[proc] * 4,
      next_visit_date: addDays(d, 30) }, user);
    const tr = db.prepare('SELECT id FROM treatments WHERE patient_id = ?').get(p.id).id;
    if (i % 2 === 0) {
      S.recordDailyVisit({ patient_id: p.id, treatment_id: tr, visit_date: addDays(d, 30), visit_type: 'procedure', session_no: 2, amount: PRICE[proc], payment_mode: mode(), next_visit_date: addDays(d, 60) }, user);
    }
    const f = lastFollowup(p.id);
    if (f) S.updateFollowup(f.id, { status: i % 4 === 1 ? 'Patient Did Not Return' : 'Unable to Reach', reason: i % 4 === 1 ? 'Busy schedule' : '' , contacted_on: addDays(t, -5) }, user);
  }
  console.log('Demo sample data loaded (set SEED_DEMO=false to disable; admins can clear it from Admin → Data).');
}

module.exports = { seedIfEmpty };
