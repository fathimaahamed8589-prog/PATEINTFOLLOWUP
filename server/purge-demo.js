'use strict';
// One-off tool: removes the OLD built-in sample patients from an existing database.
//   npm run purge-demo            -> dry run: lists what would be deleted, changes nothing
//   npm run purge-demo -- --apply -> takes a backup, then deletes ONLY the matching records
// A patient is treated as sample data only if BOTH its name AND mobile number exactly match the
// fictional records the app used to generate. Real patients are never touched. Users, settings,
// procedures and the database structure are not modified.
const { db, tx, backupNow, DB_FILE } = require('./db');

const DEMO = [
  ['Priya Sharma', '9840010125'],
  ['Anjali Menon', '9840010203'],
  ['Rahul Verma', '9840010282'],
  ['Sneha Iyer', '9840010328'],
  ['Mohammed Faisal', '9840010384'],
  ['Kavya Reddy', '9840010444'],
  ['Deepak Nair', '9840010497'],
  ['Lakshmi Narayanan', '9840010554'],
  ['Ayesha Khan', '9840010659'],
  ['Suresh Kumar', '9840010750'],
  ['Pooja Patel', '9840010874'],
  ['Arjun Singh', '9840010936'],
  ['Divya Krishnan', '9840011046'],
  ['Imran Sheikh', '9840011142'],
  ['Meera Joshi', '9840011208'],
  ['Vikram Rao', '9840011299'],
  ['Nisha Gupta', '9840011348'],
  ['Harish Babu', '9840011385'],
  ['Shalini Das', '9840011468'],
  ['Rekha Pillai', '9840011592'],
  ['Aditya Mehta', '9840011692'],
  ['Fatima Begum', '9840011753'],
  ['Karthik Subramanian', '9840011846'],
  ['Sunita Rao', '9840011915'],
  ['Tanvi Desai', '9840011997'],
  ['Naveen Chandra', '9840012090'],
  ['Bhavna Kapoor', '9840012133'],
  ['Gopal Krishna', '9840012230'],
  ['Rohini Thomas', '9840012283'],
  ['Sanjay Malhotra', '9840012336'],
  ['Neha Bansal', '9840012389'],
  ['Yusuf Ali', '9840012442'],
  ['Aarti Nambiar', '9840012471'],
  ['Rohit Jain', '9840012500'],
  ['Swati Kulkarni', '9840012529'],
  ['Manoj Pillai', '9840012558'],
  ['Zainab Hussain', '9840012587'],
  ['Gautham Raj', '9840012616'],
  ['Ishita Roy', '9840012645'],
  ['Prakash Shetty', '9840012674'],
  ['Anita Dsouza', '9840012703'],
  ['Varun Bhat', '9840012732'],
  ['Leela Ramesh', '9840012761'],
  ['Sandeep Gill', '9840012790'],
  ['Hema Latha', '9840012819'],
  ['Omar Farooq', '9840012848'],
];

const apply = process.argv.includes('--apply');
const find = db.prepare('SELECT id, pid, name, mobile FROM patients WHERE name = ? AND mobile = ?');
const matches = DEMO.map(([n, m]) => find.get(n, m)).filter(Boolean);
const total = db.prepare('SELECT COUNT(*) n FROM patients').get().n;
console.log(`Database: ${DB_FILE}`);
console.log(`Patients in database: ${total}  |  matching the old sample data: ${matches.length}  |  other (kept): ${total - matches.length}`);
for (const p of matches) console.log(`  ${p.pid}  ${p.name}  ${p.mobile}`);
if (!matches.length) { console.log('Nothing to remove.'); process.exit(0); }
if (!apply) { console.log('\nDry run only. Re-run with --apply to delete these records (a backup is taken first).'); process.exit(0); }

const backup = backupNow('before-purge-demo');
tx(() => {
  const del = db.prepare('DELETE FROM patients WHERE id = ?'); // treatments, visits, follow-ups and follow-up logs cascade
  const aud = db.prepare("DELETE FROM audit_log WHERE entity = 'patient' AND entity_id = ?");
  for (const p of matches) { aud.run(String(p.id)); del.run(p.id); }
});
const left = db.prepare('SELECT COUNT(*) n FROM patients').get().n;
console.log(`\nDeleted ${matches.length} sample patients and their visits, payments and follow-ups. Patients remaining: ${left}. Backup: ${backup}`);
