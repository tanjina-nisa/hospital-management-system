'use strict';

const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
  });
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// ---------- configuration ----------
// Vercel's filesystem is read-only except /tmp, so data lives in /tmp there.
const DATA_DIR = process.env.DATA_DIR
  || (process.env.VERCEL ? path.join(os.tmpdir(), 'hms-data') : path.join(__dirname, 'data'));
const DB_FILE = path.join(DATA_DIR, 'db.json');
const TZ = process.env.HOSPITAL_TZ || 'Asia/Dhaka';
const AI_MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const TOKEN_SECRET = process.env.ADMIN_SECRET || ADMIN_PASSWORD || 'dev-only-secret';
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const GENDERS = ['Male', 'Female', 'Other'];
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const APPT_STATUSES = ['Scheduled', 'Completed', 'Cancelled', 'No-show'];
const APPT_TRANSITIONS = {
  Scheduled: ['Completed', 'Cancelled', 'No-show'],
  Completed: [],
  Cancelled: [],
  'No-show': [],
};
const INVOICE_STATUSES = ['Unpaid', 'Paid', 'Void'];
const PAYMENT_METHODS = ['Cash', 'Card', 'Mobile banking', 'Insurance'];
const SLOT_MINUTES = 30;
const MAX_LINE_ITEMS = 20;

const PHONE_RE = /^\+?[0-9][0-9 ()-]{6,18}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const FIELDS = {
  patients: ['name', 'dob', 'gender', 'phone', 'email', 'bloodGroup', 'address',
    'emergencyName', 'emergencyPhone', 'allergies', 'diagnosis'],
  doctors: ['name', 'department', 'qualification', 'phone', 'email', 'fee',
    'workDays', 'startTime', 'endTime', 'available'],
  appointments: ['patientId', 'doctorId', 'date', 'time', 'reason'],
  invoices: ['patientId', 'appointmentId', 'items', 'discount'],
};

// ---------- errors ----------
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- dates (hospital local time) ----------
const todayInTZ = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const nowTimeInTZ = () => new Date().toLocaleTimeString('en-GB', {
  timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false,
});
const weekdayOf = (date) => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
const toMinutes = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const fromMinutes = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

function ageFrom(dob) {
  const [ty, tm, td] = todayInTZ().split('-').map(Number);
  const [y, m, d] = dob.split('-').map(Number);
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age -= 1;
  return age;
}

// ---------- storage ----------
function seedDB() {
  return {
    doctors: [
      { id: 'do1', name: 'Dr. Rahman Hossain', department: 'Cardiology', qualification: 'MBBS, MD (Cardiology)',
        phone: '+8801700000001', email: 'rahman@medicare.example', fee: 1200,
        workDays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'], startTime: '09:00', endTime: '16:00', available: true },
      { id: 'do2', name: 'Dr. Nusrat Jahan', department: 'Pediatrics', qualification: 'MBBS, DCH',
        phone: '+8801700000002', email: 'nusrat@medicare.example', fee: 800,
        workDays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'], startTime: '10:00', endTime: '18:00', available: true },
      { id: 'do3', name: 'Dr. Imran Kabir', department: 'Orthopedics', qualification: 'MBBS, MS (Ortho)',
        phone: '+8801700000003', email: 'imran@medicare.example', fee: 1000,
        workDays: ['Sat', 'Mon', 'Wed'], startTime: '14:00', endTime: '20:00', available: false },
    ],
    patients: [
      { id: 'pa1', mrn: 'MRN-000001', name: 'Karim Uddin', dob: '1972-05-14', gender: 'Male',
        phone: '+8801800000001', email: '', bloodGroup: 'B+', address: 'Mirpur, Dhaka',
        emergencyName: 'Rahela Uddin', emergencyPhone: '+8801800000011', allergies: 'Penicillin',
        diagnosis: 'Hypertension', createdAt: new Date().toISOString() },
      { id: 'pa2', mrn: 'MRN-000002', name: 'Sadia Afrin', dob: '1997-09-02', gender: 'Female',
        phone: '+8801800000002', email: 'sadia@example.com', bloodGroup: 'O+', address: 'Dhanmondi, Dhaka',
        emergencyName: 'Tanvir Afrin', emergencyPhone: '+8801800000012', allergies: '',
        diagnosis: 'Asthma', createdAt: new Date().toISOString() },
    ],
    appointments: [
      { id: 'ap1', patientId: 'pa1', doctorId: 'do1', date: '2026-12-22', time: '10:30', status: 'Scheduled',
        reason: 'Blood pressure follow-up', fee: 1200, createdAt: new Date().toISOString() },
      { id: 'ap2', patientId: 'pa2', doctorId: 'do2', date: '2026-12-19', time: '11:00', status: 'Completed',
        reason: 'Breathing difficulty', fee: 800, diagnosis: 'Asthma exacerbation',
        prescription: 'Salbutamol inhaler as needed', notes: 'Review in two weeks',
        createdAt: new Date().toISOString() },
    ],
    invoices: [
      { id: 'iv1', number: 'INV-000001', patientId: 'pa2', appointmentId: 'ap2',
        items: [{ description: 'Consultation - Dr. Nusrat Jahan', amount: 800 }],
        subtotal: 800, discount: 0, total: 800, status: 'Paid', paymentMethod: 'Cash',
        paidOn: '2026-12-19', paidAt: new Date().toISOString(), createdAt: new Date().toISOString() },
    ],
    audit: [],
    counters: { mrn: 2, invoice: 1 },
  };
}

function saveDB(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE); // atomic replace, so a crash never leaves a half-written file
}

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    const db = seedDB();
    saveDB(db);
    return db;
  }
  const stored = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  return { ...seedDB(), audit: [], ...stored, counters: { mrn: 0, invoice: 0, ...(stored.counters || {}) } };
}

// ---------- helpers ----------
const newId = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;

function clean(body, fields) {
  const out = {};
  for (const f of fields) {
    let v = body[f];
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') v = v.trim().slice(0, 1000);
    out[f] = v;
  }
  return out;
}

function coerce(coll, d) {
  if (coll === 'doctors') {
    if ('fee' in d) d.fee = Number(d.fee);
    if ('available' in d) d.available = d.available === true || d.available === 'true';
    if (typeof d.workDays === 'string') d.workDays = d.workDays.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (coll === 'invoices') {
    if ('discount' in d) d.discount = Number(d.discount);
    if (Array.isArray(d.items)) {
      d.items = d.items.map((i) => ({
        description: String(i?.description || '').trim().slice(0, 200),
        amount: Number(i?.amount),
      }));
    }
  }
  return d;
}

const req = (d, f) => d[f] === undefined || d[f] === null || d[f] === '';

function validate(coll, d, db, opts = {}) {
  if (coll === 'patients') {
    for (const f of ['name', 'dob', 'gender', 'phone']) {
      if (req(d, f)) throw new ApiError(400, `${f} is required`);
    }
    if (d.name.length < 2) throw new ApiError(400, 'Name is too short');
    if (!DATE_RE.test(d.dob) || Number.isNaN(Date.parse(d.dob))) throw new ApiError(400, 'Date of birth must be YYYY-MM-DD');
    if (d.dob > todayInTZ()) throw new ApiError(400, 'Date of birth cannot be in the future');
    if (ageFrom(d.dob) > 130) throw new ApiError(400, 'Date of birth is not plausible');
    if (!GENDERS.includes(d.gender)) throw new ApiError(400, 'Gender is invalid');
    if (!PHONE_RE.test(d.phone)) throw new ApiError(400, 'Phone number is invalid');
    if (d.email && !EMAIL_RE.test(d.email)) throw new ApiError(400, 'Email is invalid');
    if (d.bloodGroup && !BLOOD_GROUPS.includes(d.bloodGroup)) throw new ApiError(400, 'Blood group is invalid');
    if (d.emergencyPhone && !PHONE_RE.test(d.emergencyPhone)) throw new ApiError(400, 'Emergency phone is invalid');
    const dup = db.patients.find((p) => p.id !== opts.id && p.phone === d.phone
      && p.name.toLowerCase() === d.name.toLowerCase());
    if (dup) throw new ApiError(409, `Possible duplicate: ${dup.mrn} already has this name and phone`);
  }

  if (coll === 'doctors') {
    for (const f of ['name', 'department', 'fee', 'workDays', 'startTime', 'endTime']) {
      if (req(d, f)) throw new ApiError(400, `${f} is required`);
    }
    if (!Number.isFinite(d.fee) || d.fee < 0 || d.fee > 100000) throw new ApiError(400, 'Fee must be a number from 0 to 100000');
    if (!Array.isArray(d.workDays) || !d.workDays.length || d.workDays.some((x) => !DAYS.includes(x))) {
      throw new ApiError(400, 'Working days are invalid');
    }
    if (!TIME_RE.test(d.startTime) || !TIME_RE.test(d.endTime)) throw new ApiError(400, 'Working hours must be HH:MM');
    if (toMinutes(d.endTime) - toMinutes(d.startTime) < SLOT_MINUTES) throw new ApiError(400, 'Working hours are too short');
    if (d.email && !EMAIL_RE.test(d.email)) throw new ApiError(400, 'Email is invalid');
  }

  if (coll === 'appointments') {
    for (const f of ['patientId', 'doctorId', 'date', 'time']) {
      if (req(d, f)) throw new ApiError(400, `${f} is required`);
    }
    const patient = db.patients.find((p) => p.id === d.patientId);
    const doctor = db.doctors.find((x) => x.id === d.doctorId);
    if (!patient) throw new ApiError(400, 'Unknown patient');
    if (!doctor) throw new ApiError(400, 'Unknown doctor');
    if (!DATE_RE.test(d.date) || Number.isNaN(Date.parse(d.date))) throw new ApiError(400, 'Date must be YYYY-MM-DD');
    if (!TIME_RE.test(d.time)) throw new ApiError(400, 'Time must be HH:MM');
    if (opts.creating && (d.date < todayInTZ() || (d.date === todayInTZ() && d.time < nowTimeInTZ()))) {
      throw new ApiError(400, 'Appointments must be booked for a future time');
    }
    const status = d.status || 'Scheduled';
    if (status !== 'Scheduled') return;

    if (!doctor.available) throw new ApiError(422, `${doctor.name} is currently unavailable`);
    const day = weekdayOf(d.date);
    if (!doctor.workDays.includes(day)) throw new ApiError(422, `${doctor.name} does not work on ${day}s`);
    const t = toMinutes(d.time);
    const start = toMinutes(doctor.startTime);
    const end = toMinutes(doctor.endTime);
    if (t < start || t + SLOT_MINUTES > end) {
      throw new ApiError(422, `Time is outside ${doctor.name}'s hours (${doctor.startTime}-${doctor.endTime})`);
    }
    if ((t - start) % SLOT_MINUTES !== 0) throw new ApiError(422, `Appointments start every ${SLOT_MINUTES} minutes`);

    const clash = (a) => a.id !== opts.id && (a.status || 'Scheduled') === 'Scheduled'
      && a.date === d.date && a.time === d.time;
    if (db.appointments.some((a) => clash(a) && a.doctorId === d.doctorId)) {
      throw new ApiError(409, 'This doctor already has an appointment at that time');
    }
    if (db.appointments.some((a) => clash(a) && a.patientId === d.patientId)) {
      throw new ApiError(409, 'This patient already has an appointment at that time');
    }
  }

  if (coll === 'invoices') {
    if (!db.patients.some((p) => p.id === d.patientId)) throw new ApiError(400, 'Unknown patient');
    if (!Array.isArray(d.items) || d.items.length < 1 || d.items.length > MAX_LINE_ITEMS) {
      throw new ApiError(400, `Add between 1 and ${MAX_LINE_ITEMS} line items`);
    }
    for (const i of d.items) {
      if (!i.description || !Number.isFinite(i.amount) || i.amount < 0) {
        throw new ApiError(400, 'Each line needs a description and a non-negative amount');
      }
    }
    const subtotal = d.items.reduce((s, i) => s + i.amount, 0);
    const discount = d.discount || 0;
    if (!Number.isFinite(discount) || discount < 0 || discount > subtotal) throw new ApiError(400, 'Discount is invalid');
    if (d.appointmentId) {
      if (!db.appointments.some((a) => a.id === d.appointmentId)) throw new ApiError(400, 'Unknown appointment');
      if (db.invoices.some((i) => i.appointmentId === d.appointmentId && i.status !== 'Void')) {
        throw new ApiError(409, 'This appointment has already been invoiced');
      }
    }
  }
}

function matches(fields, query) {
  const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((t) => fields.some((f) => String(f ?? '').toLowerCase().includes(t)));
}

function paginate(items, query) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const total = items.length;
  return {
    items: items.slice((page - 1) * limit, page * limit),
    total,
    page,
    pages: Math.max(Math.ceil(total / limit), 1),
    limit,
  };
}

function audit(req, db, action, collection, id, summary) {
  db.audit.unshift({
    at: new Date().toISOString(),
    user: req.user || 'system',
    action,
    collection,
    id,
    summary,
  });
  db.audit = db.audit.slice(0, 1000);
}

const presentPatient = (p) => ({ ...p, age: ageFrom(p.dob) });

function enrichAppointment(db, a) {
  const patient = db.patients.find((p) => p.id === a.patientId);
  const doctor = db.doctors.find((d) => d.id === a.doctorId);
  const invoice = db.invoices.find((i) => i.appointmentId === a.id && i.status !== 'Void');
  return {
    ...a,
    fee: a.fee ?? (doctor ? doctor.fee : 0),
    patientName: patient ? patient.name : 'Unknown',
    patientMrn: patient ? patient.mrn : '',
    doctorName: doctor ? doctor.name : 'Unknown',
    doctorDepartment: doctor ? doctor.department : '',
    invoiceId: invoice ? invoice.id : null,
    invoiceStatus: invoice ? invoice.status : null,
  };
}

function enrichInvoice(db, i) {
  const patient = db.patients.find((p) => p.id === i.patientId);
  return { ...i, patientName: patient ? patient.name : 'Unknown', patientMrn: patient ? patient.mrn : '' };
}

function labelOf(collection, r) {
  if (collection === 'appointments') {
    return `${r.date} ${r.time}: ${r.patientName} with ${r.doctorName} (${r.status})`;
  }
  if (collection === 'doctors') return `${r.name}, ${r.department}`;
  if (collection === 'invoices') return `${r.number}: ${r.patientName}, ${r.total} BDT (${r.status})`;
  return `${r.name} (${r.mrn}), ${r.diagnosis || 'no diagnosis recorded'}`;
}

function searchDB(db, query, limit = 15) {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  if (!terms.length) return [];
  const hits = [];
  const sources = {
    patients: db.patients.map((p) => ({ record: presentPatient(p) })),
    doctors: db.doctors.map((d) => ({ record: d })),
    appointments: db.appointments.map((a) => ({ record: enrichAppointment(db, a) })),
  };
  for (const [collection, items] of Object.entries(sources)) {
    for (const { record } of items) {
      const text = Object.values(record).join(' ').toLowerCase();
      const score = terms.filter((t) => text.includes(t)).length;
      if (score) hits.push({ collection, score, record });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

function csvCell(v) {
  if (v === undefined || v === null) return '';
  let s = Array.isArray(v) ? v.join('; ') : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`; // blocks spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---------- public routes ----------
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    version: '2.0.0',
    aiEnabled: Boolean(process.env.ANTHROPIC_API_KEY),
    adminEnabled: Boolean(ADMIN_PASSWORD),
  });
});

// ---------- auth ----------
const loginAttempts = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip) || { count: 0, reset: now + LOGIN_WINDOW_MS };
  if (now > rec.reset) {
    rec.count = 0;
    rec.reset = now + LOGIN_WINDOW_MS;
  }
  rec.count += 1;
  loginAttempts.set(ip, rec);
  return rec.count > LOGIN_MAX_ATTEMPTS;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function signToken(user) {
  const payload = Buffer.from(JSON.stringify({ user, exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

app.post('/api/auth/login', (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin login is not configured on this server' });
  if (rateLimited(req.ip)) {
    return res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes.' });
  }
  const { username = '', password = '' } = req.body || {};
  if (!safeEqual(username, ADMIN_USERNAME) || !safeEqual(password, ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  loginAttempts.delete(req.ip);
  res.json({ token: signToken(ADMIN_USERNAME), user: ADMIN_USERNAME });
});

// Everything below needs a valid admin token.
app.use('/api', (req, res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const session = verifyToken(token);
  if (!session) return res.status(401).json({ error: 'Please log in as admin' });
  req.user = session.user;
  next();
});

app.get('/api/me', (req, res) => res.json({ user: req.user }));

// ---------- dashboard ----------
app.get('/api/dashboard', (req, res) => {
  const db = loadDB();
  const today = todayInTZ();
  const weekEnd = new Date(Date.parse(`${today}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
  const monthPrefix = today.slice(0, 7);

  const byStatus = Object.fromEntries(APPT_STATUSES.map((s) => [s, 0]));
  db.appointments.forEach((a) => { byStatus[a.status || 'Scheduled'] += 1; });

  const paid = db.invoices.filter((i) => i.status === 'Paid');
  const unpaid = db.invoices.filter((i) => i.status === 'Unpaid');
  const upcoming = db.appointments
    .filter((a) => (a.status || 'Scheduled') === 'Scheduled' && a.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .slice(0, 6)
    .map((a) => enrichAppointment(db, a));

  const doctorLoad = db.doctors.map((d) => ({
    id: d.id,
    name: d.name,
    department: d.department,
    upcomingWeek: db.appointments.filter((a) => a.doctorId === d.id
      && (a.status || 'Scheduled') === 'Scheduled' && a.date >= today && a.date <= weekEnd).length,
  }));

  res.json({
    totals: { patients: db.patients.length, doctors: db.doctors.length, appointments: db.appointments.length },
    today: db.appointments.filter((a) => a.date === today && (a.status || 'Scheduled') !== 'Cancelled').length,
    byStatus,
    revenueThisMonth: paid
      .filter((i) => (i.paidOn || '').startsWith(monthPrefix))
      .reduce((s, i) => s + i.total, 0),
    unpaid: { count: unpaid.length, amount: unpaid.reduce((s, i) => s + i.total, 0) },
    upcoming,
    doctorLoad,
    recentActivity: db.audit.slice(0, 6),
    currency: 'BDT',
  });
});

// ---------- patients ----------
app.get('/api/patients', (req, res) => {
  const db = loadDB();
  let items = db.patients;
  if (req.query.q) items = items.filter((p) => matches([p.name, p.phone, p.mrn, p.email, p.diagnosis], req.query.q));
  items = [...items].sort((a, b) => a.name.localeCompare(b.name)).map(presentPatient);
  res.json(paginate(items, req.query));
});

app.get('/api/patients/:id', (req, res) => {
  const db = loadDB();
  const patient = db.patients.find((p) => p.id === req.params.id);
  if (!patient) throw new ApiError(404, 'Patient not found');
  res.json({
    patient: presentPatient(patient),
    appointments: db.appointments
      .filter((a) => a.patientId === patient.id)
      .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
      .map((a) => enrichAppointment(db, a)),
    invoices: db.invoices.filter((i) => i.patientId === patient.id).map((i) => enrichInvoice(db, i)),
  });
});

app.post('/api/patients', (req, res) => {
  const db = loadDB();
  const data = coerce('patients', clean(req.body || {}, FIELDS.patients));
  validate('patients', data, db, { creating: true });
  db.counters.mrn += 1;
  const item = {
    id: newId('pt'),
    mrn: `MRN-${String(db.counters.mrn).padStart(6, '0')}`,
    ...data,
    createdAt: new Date().toISOString(),
  };
  db.patients.push(item);
  audit(req, db, 'create', 'patients', item.id, `Registered ${item.name} (${item.mrn})`);
  saveDB(db);
  res.status(201).json(presentPatient(item));
});

app.put('/api/patients/:id', (req, res) => {
  const db = loadDB();
  const idx = db.patients.findIndex((p) => p.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Patient not found');
  const data = coerce('patients', clean(req.body || {}, FIELDS.patients));
  const merged = { ...db.patients[idx], ...data };
  validate('patients', merged, db, { id: req.params.id });
  db.patients[idx] = { ...merged, updatedAt: new Date().toISOString() };
  audit(req, db, 'update', 'patients', req.params.id, `Updated ${merged.name} (${merged.mrn})`);
  saveDB(db);
  res.json(presentPatient(db.patients[idx]));
});

app.delete('/api/patients/:id', (req, res) => {
  const db = loadDB();
  const patient = db.patients.find((p) => p.id === req.params.id);
  if (!patient) throw new ApiError(404, 'Patient not found');
  if (db.appointments.some((a) => a.patientId === patient.id) || db.invoices.some((i) => i.patientId === patient.id)) {
    throw new ApiError(409, 'This patient has appointments or invoices and cannot be deleted');
  }
  db.patients = db.patients.filter((p) => p.id !== patient.id);
  audit(req, db, 'delete', 'patients', patient.id, `Deleted ${patient.name} (${patient.mrn})`);
  saveDB(db);
  res.json({ ok: true });
});

// ---------- doctors ----------
app.get('/api/doctors', (req, res) => {
  const db = loadDB();
  let items = db.doctors;
  if (req.query.q) items = items.filter((d) => matches([d.name, d.department, d.qualification], req.query.q));
  if (req.query.department) items = items.filter((d) => d.department === req.query.department);
  items = [...items].sort((a, b) => a.name.localeCompare(b.name));
  res.json(paginate(items, req.query));
});

app.post('/api/doctors', (req, res) => {
  const db = loadDB();
  const data = coerce('doctors', clean(req.body || {}, FIELDS.doctors));
  data.available = data.available ?? true;
  validate('doctors', data, db);
  const item = { id: newId('dr'), ...data, createdAt: new Date().toISOString() };
  db.doctors.push(item);
  audit(req, db, 'create', 'doctors', item.id, `Added ${item.name}, ${item.department}`);
  saveDB(db);
  res.status(201).json(item);
});

app.put('/api/doctors/:id', (req, res) => {
  const db = loadDB();
  const idx = db.doctors.findIndex((d) => d.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Doctor not found');
  const data = coerce('doctors', clean(req.body || {}, FIELDS.doctors));
  const merged = { ...db.doctors[idx], ...data };
  validate('doctors', merged, db);
  db.doctors[idx] = { ...merged, updatedAt: new Date().toISOString() };
  audit(req, db, 'update', 'doctors', req.params.id, `Updated ${merged.name}`);
  saveDB(db);
  res.json(db.doctors[idx]);
});

app.delete('/api/doctors/:id', (req, res) => {
  const db = loadDB();
  const doctor = db.doctors.find((d) => d.id === req.params.id);
  if (!doctor) throw new ApiError(404, 'Doctor not found');
  if (db.appointments.some((a) => a.doctorId === doctor.id)) {
    throw new ApiError(409, 'This doctor has appointment history. Mark them unavailable instead.');
  }
  db.doctors = db.doctors.filter((d) => d.id !== doctor.id);
  audit(req, db, 'delete', 'doctors', doctor.id, `Removed ${doctor.name}`);
  saveDB(db);
  res.json({ ok: true });
});

// ---------- availability ----------
app.get('/api/availability', (req, res) => {
  const db = loadDB();
  const { doctorId, date } = req.query;
  const doctor = db.doctors.find((d) => d.id === doctorId);
  if (!doctor) throw new ApiError(400, 'Unknown doctor');
  if (!DATE_RE.test(date || '')) throw new ApiError(400, 'Date must be YYYY-MM-DD');

  const working = doctor.available && doctor.workDays.includes(weekdayOf(date));
  const now = date === todayInTZ() ? nowTimeInTZ() : '00:00';
  const taken = new Set(db.appointments
    .filter((a) => a.doctorId === doctor.id && a.date === date && (a.status || 'Scheduled') === 'Scheduled')
    .map((a) => a.time));
  const slots = [];
  if (working) {
    for (let t = toMinutes(doctor.startTime); t + SLOT_MINUTES <= toMinutes(doctor.endTime); t += SLOT_MINUTES) {
      const time = fromMinutes(t);
      slots.push({ time, free: !taken.has(time) && time >= now });
    }
  }
  res.json({ doctorId, date, working, slots });
});

// ---------- appointments ----------
app.get('/api/appointments', (req, res) => {
  const db = loadDB();
  const q = req.query;
  let items = db.appointments;
  if (q.date) items = items.filter((a) => a.date === q.date);
  if (q.from) items = items.filter((a) => a.date >= q.from);
  if (q.to) items = items.filter((a) => a.date <= q.to);
  if (q.status) items = items.filter((a) => (a.status || 'Scheduled') === q.status);
  if (q.doctorId) items = items.filter((a) => a.doctorId === q.doctorId);
  if (q.patientId) items = items.filter((a) => a.patientId === q.patientId);
  items = [...items]
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .map((a) => enrichAppointment(db, a));
  res.json(paginate(items, q));
});

app.post('/api/appointments', (req, res) => {
  const db = loadDB();
  const data = coerce('appointments', clean(req.body || {}, FIELDS.appointments));
  data.status = 'Scheduled';
  validate('appointments', data, db, { creating: true });
  const doctor = db.doctors.find((d) => d.id === data.doctorId);
  const item = { id: newId('ap'), ...data, fee: doctor.fee, createdAt: new Date().toISOString() };
  db.appointments.push(item);
  audit(req, db, 'create', 'appointments', item.id, `Booked ${data.date} ${data.time} with ${doctor.name}`);
  saveDB(db);
  res.status(201).json(enrichAppointment(db, item));
});

app.put('/api/appointments/:id', (req, res) => {
  const db = loadDB();
  const idx = db.appointments.findIndex((a) => a.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Appointment not found');
  const current = db.appointments[idx];
  if ((current.status || 'Scheduled') !== 'Scheduled') {
    throw new ApiError(409, 'Only scheduled appointments can be changed');
  }
  const data = coerce('appointments', clean(req.body || {}, FIELDS.appointments));
  const merged = { ...current, ...data, status: 'Scheduled' };
  validate('appointments', merged, db, { id: req.params.id });
  if (merged.doctorId !== current.doctorId) merged.fee = db.doctors.find((d) => d.id === merged.doctorId).fee;
  db.appointments[idx] = { ...merged, updatedAt: new Date().toISOString() };
  audit(req, db, 'update', 'appointments', req.params.id, `Rescheduled to ${merged.date} ${merged.time}`);
  saveDB(db);
  res.json(enrichAppointment(db, db.appointments[idx]));
});

app.patch('/api/appointments/:id/status', (req, res) => {
  const db = loadDB();
  const idx = db.appointments.findIndex((a) => a.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Appointment not found');
  const current = db.appointments[idx];
  const next = req.body?.status;
  const allowed = APPT_TRANSITIONS[current.status || 'Scheduled'] || [];
  if (!allowed.includes(next)) {
    throw new ApiError(409, `Cannot change status from ${current.status || 'Scheduled'} to ${next || 'nothing'}`);
  }
  const updated = { ...current, status: next, updatedAt: new Date().toISOString() };
  if (next === 'Completed') {
    updated.diagnosis = String(req.body.diagnosis || '').slice(0, 1000);
    updated.prescription = String(req.body.prescription || '').slice(0, 2000);
    updated.notes = String(req.body.notes || '').slice(0, 2000);
  }
  db.appointments[idx] = updated;
  audit(req, db, 'status', 'appointments', current.id, `${current.date} ${current.time}: ${current.status} to ${next}`);
  saveDB(db);
  res.json(enrichAppointment(db, updated));
});

app.delete('/api/appointments/:id', (req, res) => {
  const db = loadDB();
  const appt = db.appointments.find((a) => a.id === req.params.id);
  if (!appt) throw new ApiError(404, 'Appointment not found');
  if (db.invoices.some((i) => i.appointmentId === appt.id && i.status !== 'Void')) {
    throw new ApiError(409, 'This appointment has an invoice. Void the invoice first.');
  }
  db.appointments = db.appointments.filter((a) => a.id !== appt.id);
  audit(req, db, 'delete', 'appointments', appt.id, `Deleted appointment on ${appt.date} ${appt.time}`);
  saveDB(db);
  res.json({ ok: true });
});

// ---------- invoices ----------
app.get('/api/invoices', (req, res) => {
  const db = loadDB();
  let items = db.invoices;
  if (req.query.status) items = items.filter((i) => i.status === req.query.status);
  if (req.query.patientId) items = items.filter((i) => i.patientId === req.query.patientId);
  items = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((i) => enrichInvoice(db, i));
  res.json(paginate(items, req.query));
});

app.get('/api/invoices/:id', (req, res) => {
  const db = loadDB();
  const inv = db.invoices.find((i) => i.id === req.params.id);
  if (!inv) throw new ApiError(404, 'Invoice not found');
  res.json(enrichInvoice(db, inv));
});

app.post('/api/invoices', (req, res) => {
  const db = loadDB();
  const data = coerce('invoices', clean(req.body || {}, FIELDS.invoices));
  if (data.appointmentId && !data.items) {
    const appt = db.appointments.find((a) => a.id === data.appointmentId);
    if (appt) {
      const doctor = db.doctors.find((d) => d.id === appt.doctorId);
      data.items = [{ description: `Consultation - ${doctor ? doctor.name : 'doctor'}`, amount: appt.fee }];
      data.patientId ??= appt.patientId;
    }
  }
  validate('invoices', data, db);
  db.counters.invoice += 1;
  const subtotal = data.items.reduce((s, i) => s + i.amount, 0);
  const discount = data.discount || 0;
  const item = {
    id: newId('iv'),
    number: `INV-${String(db.counters.invoice).padStart(6, '0')}`,
    patientId: data.patientId,
    appointmentId: data.appointmentId || null,
    items: data.items,
    subtotal,
    discount,
    total: subtotal - discount,
    status: 'Unpaid',
    createdAt: new Date().toISOString(),
  };
  db.invoices.push(item);
  audit(req, db, 'create', 'invoices', item.id, `Issued ${item.number} for ${item.total} BDT`);
  saveDB(db);
  res.status(201).json(enrichInvoice(db, item));
});

app.patch('/api/invoices/:id/pay', (req, res) => {
  const db = loadDB();
  const idx = db.invoices.findIndex((i) => i.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Invoice not found');
  const inv = db.invoices[idx];
  if (inv.status !== 'Unpaid') throw new ApiError(409, `Invoice is ${inv.status}`);
  const method = req.body?.paymentMethod;
  if (!PAYMENT_METHODS.includes(method)) throw new ApiError(400, 'Choose a valid payment method');
  db.invoices[idx] = { ...inv, status: 'Paid', paymentMethod: method, paidOn: todayInTZ(), paidAt: new Date().toISOString() };
  audit(req, db, 'payment', 'invoices', inv.id, `${inv.number} paid by ${method}: ${inv.total} BDT`);
  saveDB(db);
  res.json(enrichInvoice(db, db.invoices[idx]));
});

app.patch('/api/invoices/:id/void', (req, res) => {
  const db = loadDB();
  const idx = db.invoices.findIndex((i) => i.id === req.params.id);
  if (idx === -1) throw new ApiError(404, 'Invoice not found');
  const inv = db.invoices[idx];
  if (inv.status !== 'Unpaid') throw new ApiError(409, 'Only unpaid invoices can be voided');
  db.invoices[idx] = { ...inv, status: 'Void', voidedAt: new Date().toISOString() };
  audit(req, db, 'void', 'invoices', inv.id, `${inv.number} voided`);
  saveDB(db);
  res.json(enrichInvoice(db, db.invoices[idx]));
});

// ---------- audit & export ----------
app.get('/api/audit', (req, res) => {
  const db = loadDB();
  res.json(paginate(db.audit, req.query));
});

const EXPORTS = {
  patients: (db) => db.patients.map(presentPatient),
  doctors: (db) => db.doctors,
  appointments: (db) => db.appointments.map((a) => enrichAppointment(db, a)),
  invoices: (db) => db.invoices.map((i) => enrichInvoice(db, i)),
};

app.get('/api/export/:collection', (req, res) => {
  const build = EXPORTS[req.params.collection];
  if (!build) throw new ApiError(404, 'Unknown export');
  const rows = build(loadDB());
  const cols = rows.length ? Object.keys(rows[0]) : [];
  const lines = [cols.join(',')];
  for (const r of rows) {
    const cell = (c) => (c === 'items' && Array.isArray(r.items)
      ? r.items.map((i) => `${i.description} ${i.amount}`)
      : r[c]);
    lines.push(cols.map((c) => csvCell(cell(c))).join(','));
  }
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${req.params.collection}.csv"`,
  }).send(`\uFEFF${lines.join('\n')}`);
});

// ---------- AI search ----------
const SYSTEM_PROMPT = `You are the AI search assistant for a hospital management system.
Answer using ONLY the hospital records provided. If the records do not contain the answer, say so.
Be concise. When listing people or appointments, name them and give the relevant dates.
Never invent records. Give administrative information only, not medical advice.`;

function localAnswer(matches) {
  if (!matches.length) return 'No matching records found. Add ANTHROPIC_API_KEY to enable AI answers.';
  return `Keyword matches (AI is off):\n${matches.slice(0, 8).map((m) => `• ${labelOf(m.collection, m.record)}`).join('\n')}`;
}

app.post('/api/ai/ask', async (req, res) => {
  const question = String(req.body?.question || '').trim().slice(0, 1000);
  if (!question) throw new ApiError(400, 'question is required');

  const db = loadDB();
  const matches = searchDB(db, question);
  const sources = matches.slice(0, 8).map((m) => ({
    collection: m.collection,
    id: m.record.id,
    label: labelOf(m.collection, m.record),
  }));

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.json({ aiEnabled: false, answer: localAnswer(matches), sources });

  const full = JSON.stringify({
    patients: db.patients.map(presentPatient),
    doctors: db.doctors,
    appointments: db.appointments.map((a) => enrichAppointment(db, a)),
  });
  const context = full.length <= 40000 ? full : JSON.stringify(matches.map((m) => m.record));

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: AI_MODEL,
        max_tokens: 600,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: `Hospital records (JSON):\n${context}\n\nQuestion: ${question}` }],
      }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error?.message || `HTTP ${r.status}`);
    const answer = data.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    res.json({ aiEnabled: true, answer, sources });
  } catch (err) {
    res.json({
      aiEnabled: true,
      warning: `AI request failed (${err.message}). Showing keyword results instead.`,
      answer: localAnswer(matches),
      sources,
    });
  }
});

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof ApiError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`MediCare HMS running on http://localhost:${port}`));
}

module.exports = app;
