'use strict';
// End-to-end API test on a throwaway database: auth, roles, follow-up automation, analytics, exports.
const os = require('os'), path = require('path'), fs = require('fs'), assert = require('assert');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'clinic-test-'));
process.env.PGLITE_MEMORY = '1'; process.env.REQUIRE_LOGIN = 'true'; process.env.ADMIN_PASSWORD = 'Test#Pass123';
const { start } = require('../server/index');
const D = require('../server/db');

(async () => {
  const srv = await start(0); const base = `http://localhost:${srv.address().port}/api`;
  let cookie = '';
  const call = async (method, url, body, raw) => {
    const r = await fetch(base + url, { method, headers: { 'X-Requested-With': 'clinic', 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return raw ? r : { status: r.status, data: await r.json().catch(() => null) };
  };
  const ok = (r, s = 200) => assert.strictEqual(r.status, s, JSON.stringify(r.data));
  const t = D.today();

  ok(await call('GET', '/dashboard'), 401);
  assert.strictEqual((await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 403, 'CSRF header required');
  ok(await call('POST', '/auth/login', { username: 'admin', password: 'wrong' }), 401);
  ok(await call('POST', '/auth/login', { username: 'admin', password: 'Test#Pass123' }));
  ok(await call('GET', '/dashboard'), 403);                      // must change password first
  ok(await call('POST', '/auth/change-password', { current: 'Test#Pass123', next: 'weak' }), 400);
  ok(await call('POST', '/auth/change-password', { current: 'Test#Pass123', next: 'Better#Pass456' }));
  ok(await call('GET', '/dashboard'));

  // register patient with a procedure + next visit -> automatic follow-up with reminder 7 days before
  const next = D.addDays(t, 14);
  let r = await call('POST', '/patients', { name: 'Test Patient', age: 30, gender: 'Female', mobile: '9876543210', consent: true, procedure: 'CO2 Laser', planned_sessions: 4, sessions_completed: 1, amount_collected: 3500, payment_mode: 'UPI', package_amount: 14000, next_visit_date: next });
  ok(r); const pid = r.data.id; assert.match(r.data.pid, /^P\d{5}$/);
  ok(await call('POST', '/patients', { name: 'Dup', mobile: '9876543210' }), 409);
  r = await call('GET', '/followups?view=open'); assert.strictEqual(r.data.length, 1);
  assert.strictEqual(r.data[0].scheduled_date, next); assert.strictEqual(r.data[0].reminder_date, D.addDays(next, -7));

  // reminder buckets: backdate -> overdue ; notification list
  await D.run('UPDATE followups SET scheduled_date = ?, reminder_date = ?', D.addDays(t, -3), D.addDays(t, -10));
  r = await call('GET', '/notifications'); assert.strictEqual(r.data.overdue.length, 1);

  // contact outcome with reason + expected return, history kept
  const fid = (await call('GET', '/followups?view=overdue')).data[0].id;
  ok(await call('PATCH', `/followups/${fid}`, { status: 'Contacted – Not Interested', reason: 'Other' }), 400); // free text required
  ok(await call('PATCH', `/followups/${fid}`, { status: 'Contacted – Planning to Visit', reason: 'Busy schedule', expected_return: D.addDays(t, 9), remarks: 'travelling' }));
  r = await call('GET', `/followups/${fid}`); assert.ok(r.data.history.length >= 2);

  // daily visit for the same course closes the open follow-up and creates the next one
  const tr = (await call('GET', `/patients/${pid}/treatments`)).data[0];
  r = await call('POST', '/visits', { patient_id: pid, treatment_id: tr.id, visit_type: 'procedure', amount: 3500, payment_mode: 'Cash', next_visit_date: D.addDays(t, 30) });
  ok(r); const prof = (await call('GET', `/patients/${pid}`)).data;
  assert.strictEqual(prof.treatments[0].completed_sessions, 2); assert.strictEqual(prof.treatments[0].balance, 7000);
  assert.strictEqual(prof.followups.filter(f => f.open).length, 1); assert.strictEqual(prof.followups.find(f => f.id === fid).status, 'Follow-up Completed');
  ok(await call('POST', '/visits', { patient_id: pid, visit_type: 'procedure', procedure: 'PRP for Hair', amount: 100 }), 400); // payment mode required

  // register & analytics
  r = await call('GET', '/register'); assert.strictEqual(r.data.summary.revenue, 7000); assert.strictEqual(r.data.summary.procedure_patients, 1);
  r = await call('GET', '/analytics/month'); assert.strictEqual(r.data.current.revenue.total, 7000); assert.strictEqual(r.data.current.procedures.groups['CO2 Laser'].count, 2);
  assert.strictEqual(r.data.current.revenue.outstanding_total, 7000);
  assert.ok((await call('GET', '/search?q=9876')).data.length === 1);

  // exports
  for (const [u, type] of [['/reports/daily-register?format=xlsx', 'spreadsheetml'], ['/reports/followups-pending?format=pdf', 'pdf'], [`/reports/patient-history?patient_id=${pid}&format=pdf`, 'pdf'], ['/admin/export/all', 'spreadsheetml']]) {
    const x = await call('GET', u, null, true); assert.strictEqual(x.status, 200, u); assert.ok(x.headers.get('content-type').includes(type), u);
    assert.ok((await x.arrayBuffer()).byteLength > 500);
  }

  // role-based access
  ok(await call('POST', '/admin/users', { username: 'frontdesk', name: 'Front Desk', role: 'staff', password: 'Desk#Pass789' }));
  cookie = ''; ok(await call('POST', '/auth/login', { username: 'frontdesk', password: 'Desk#Pass789' }));
  ok(await call('POST', '/auth/change-password', { current: 'Desk#Pass789', next: 'Desk#Pass7890' }));
  ok(await call('GET', '/followups')); ok(await call('GET', '/analytics/month'), 403); ok(await call('GET', '/admin/users'), 403); ok(await call('GET', '/reports/revenue'), 403);

  // empty-state + clear data
  cookie = ''; ok(await call('POST', '/auth/login', { username: 'admin', password: 'Better#Pass456' }));
  assert.strictEqual((await call('GET', '/admin/backup-status')).data.last, t); // export marks a fresh backup
  ok(await call('POST', '/admin/clear-clinical-data', { confirm: 'DELETE' }));
  assert.strictEqual((await call('GET', '/patients')).data.length, 0);
  r = await call('POST', '/patients', { name: 'After Clear', mobile: '9000000001' }); ok(r); assert.strictEqual(r.data.pid, 'P00001'); // numbering restarts
  console.log('All smoke tests passed ✔'); srv.close(); process.exit(0);
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
