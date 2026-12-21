'use strict';

// Run with: npm test
// Uses an isolated temporary data directory, so your real data is never touched.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hms-test-'));
process.env.ADMIN_PASSWORD = 'test-pass-123';
process.env.ADMIN_SECRET = 'test-secret';
delete process.env.ANTHROPIC_API_KEY;

const app = require('../server');
let server;
let base;
let token;

const call = async (method, url, body, auth = true) => {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
};

// Next Monday-to-Saturday date (Asia/Dhaka) that falls on a given weekday name.
const futureDate = (weekday) => {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 7);
  while (names[d.getUTCDay()] !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = await call('POST', '/api/auth/login', { username: 'admin', password: 'test-pass-123' }, false);
  token = login.data.token;
});

after(() => {
  server.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

test('health is public and reports feature flags', async () => {
  const r = await call('GET', '/api/health', undefined, false);
  assert.equal(r.status, 200);
  assert.equal(r.data.adminEnabled, true);
  assert.equal(r.data.aiEnabled, false);
});

test('API rejects requests without a valid token', async () => {
  const r = await call('GET', '/api/patients', undefined, false);
  assert.equal(r.status, 401);
});

test('wrong password is rejected', async () => {
  const r = await call('POST', '/api/auth/login', { username: 'admin', password: 'nope' }, false);
  assert.equal(r.status, 401);
});

test('security headers are set', async () => {
  const r = await call('GET', '/api/health', undefined, false);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('patient registration validates input and assigns an MRN', async () => {
  const bad = await call('POST', '/api/patients', { name: 'A', dob: '1990-01-01', gender: 'Male', phone: '123' });
  assert.equal(bad.status, 400);

  const ok = await call('POST', '/api/patients', {
    name: 'Rafiqul Islam', dob: '1985-03-10', gender: 'Male', phone: '+8801911111111',
  });
  assert.equal(ok.status, 201);
  assert.match(ok.data.mrn, /^MRN-\d{6}$/);
  assert.equal(typeof ok.data.age, 'number');
});

test('duplicate patient (same name and phone) is blocked', async () => {
  const r = await call('POST', '/api/patients', {
    name: 'rafiqul islam', dob: '1985-03-10', gender: 'Male', phone: '+8801911111111',
  });
  assert.equal(r.status, 409);
});

test('doctor cannot be booked on a day they do not work', async () => {
  const doctors = (await call('GET', '/api/doctors?limit=100')).data.items;
  const doc = doctors.find((d) => d.name.includes('Rahman'));
  const offDay = ['Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'].find((x) => !doc.workDays.includes(x));
  const patients = (await call('GET', '/api/patients?limit=100')).data.items;
  const r = await call('POST', '/api/appointments', {
    patientId: patients[0].id, doctorId: doc.id, date: futureDate(offDay), time: '10:00',
  });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /does not work/);
});

test('appointment outside working hours is rejected', async () => {
  const doctors = (await call('GET', '/api/doctors?limit=100')).data.items;
  const doc = doctors.find((d) => d.name.includes('Rahman')); // 09:00-16:00
  const patients = (await call('GET', '/api/patients?limit=100')).data.items;
  const day = futureDate(doc.workDays[0]);
  const r = await call('POST', '/api/appointments', {
    patientId: patients[0].id, doctorId: doc.id, date: day, time: '18:00',
  });
  assert.equal(r.status, 422);
});

test('double-booking the same doctor slot is blocked, and availability reflects it', async () => {
  const doctors = (await call('GET', '/api/doctors?limit=100')).data.items;
  const doc = doctors.find((d) => d.name.includes('Rahman'));
  const patients = (await call('GET', '/api/patients?limit=100')).data.items;
  const day = futureDate(doc.workDays[0]);

  const first = await call('POST', '/api/appointments', {
    patientId: patients[0].id, doctorId: doc.id, date: day, time: '10:00',
  });
  assert.equal(first.status, 201);
  assert.equal(first.data.fee, doc.fee);

  const second = await call('POST', '/api/appointments', {
    patientId: patients[1].id, doctorId: doc.id, date: day, time: '10:00',
  });
  assert.equal(second.status, 409);

  const avail = await call('GET', `/api/availability?doctorId=${doc.id}&date=${day}`);
  const slot = avail.data.slots.find((s) => s.time === '10:00');
  assert.equal(slot.free, false);
});

test('appointment status follows allowed transitions only', async () => {
  const list = (await call('GET', '/api/appointments?status=Scheduled&limit=100')).data.items;
  const appt = list[0];
  const completed = await call('PATCH', `/api/appointments/${appt.id}/status`, {
    status: 'Completed', diagnosis: 'Routine check', prescription: 'None',
  });
  assert.equal(completed.status, 200);
  assert.equal(completed.data.diagnosis, 'Routine check');

  const back = await call('PATCH', `/api/appointments/${appt.id}/status`, { status: 'Cancelled' });
  assert.equal(back.status, 409);
});

test('invoice is issued for a completed visit, totals are computed, and it is paid once', async () => {
  const completed = (await call('GET', '/api/appointments?status=Completed&limit=100')).data.items
    .find((a) => !a.invoiceId);
  assert.ok(completed, 'a completed uninvoiced appointment exists');

  const inv = await call('POST', '/api/invoices', {
    patientId: completed.patientId,
    appointmentId: completed.id,
    discount: 100,
    items: [{ description: 'Consultation', amount: 1000 }, { description: 'ECG', amount: 300 }],
  });
  assert.equal(inv.status, 201);
  assert.equal(inv.data.subtotal, 1300);
  assert.equal(inv.data.total, 1200);
  assert.match(inv.data.number, /^INV-\d{6}$/);

  const dup = await call('POST', '/api/invoices', {
    patientId: completed.patientId, appointmentId: completed.id, items: [{ description: 'x', amount: 1 }],
  });
  assert.equal(dup.status, 409);

  const paid = await call('PATCH', `/api/invoices/${inv.data.id}/pay`, { paymentMethod: 'Card' });
  assert.equal(paid.data.status, 'Paid');
  const again = await call('PATCH', `/api/invoices/${inv.data.id}/pay`, { paymentMethod: 'Cash' });
  assert.equal(again.status, 409);
});

test('patients with appointments cannot be deleted', async () => {
  const appt = (await call('GET', '/api/appointments?limit=100')).data.items[0];
  const r = await call('DELETE', `/api/patients/${appt.patientId}`);
  assert.equal(r.status, 409);
});

test('dashboard summarises revenue and outstanding balance', async () => {
  const r = await call('GET', '/api/dashboard');
  assert.equal(r.status, 200);
  assert.ok(r.data.totals.patients >= 3);
  assert.equal(typeof r.data.revenueThisMonth, 'number');
  assert.ok(Array.isArray(r.data.doctorLoad));
});

test('every write is recorded in the audit log', async () => {
  const r = await call('GET', '/api/audit?limit=100');
  const actions = r.data.items.map((e) => e.action);
  assert.ok(actions.includes('create'));
  assert.ok(actions.includes('status'));
  assert.ok(actions.includes('payment'));
  assert.equal(r.data.items[0].user, 'admin');
});

test('CSV export is downloadable and neutralises formula injection', async () => {
  await call('POST', '/api/patients', {
    name: '=HYPERLINK("http://x")', dob: '1990-05-05', gender: 'Other', phone: '+8801922222222',
  });
  const r = await fetch(`${base}/api/export/patients`, { headers: { authorization: `Bearer ${token}` } });
  assert.match(r.headers.get('content-disposition'), /patients\.csv/);
  const csv = await r.text();
  assert.ok(csv.includes("'=HYPERLINK"), 'formula is prefixed with an apostrophe');
});

test('unknown routes return JSON 404', async () => {
  const r = await call('GET', '/api/does-not-exist');
  assert.equal(r.status, 404);
  assert.ok(r.data.error);
});
