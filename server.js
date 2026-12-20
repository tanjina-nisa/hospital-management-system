'use strict';

const crypto = require('crypto');
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Vercel's filesystem is read-only except /tmp, so data is kept in /tmp there.
const DATA_DIR = process.env.DATA_DIR
  || (process.env.VERCEL ? path.join(os.tmpdir(), 'hms-data') : path.join(__dirname, 'data'));
const DB_FILE = path.join(DATA_DIR, 'db.json');
const AI_MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';
const STATUSES = ['Scheduled', 'Completed', 'Cancelled'];

// Admin login. Set ADMIN_PASSWORD (required) and ADMIN_SECRET (recommended) as environment variables.
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const TOKEN_SECRET = process.env.ADMIN_SECRET || ADMIN_PASSWORD || 'dev-only-secret';
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

const SEED = {
  doctors: [
    { id: 'do1', name: 'Dr. Rahman Hossain', specialty: 'Cardiology', phone: '+8801700000001', email: 'rahman@example.com', available: true },
    { id: 'do2', name: 'Dr. Nusrat Jahan', specialty: 'Pediatrics', phone: '+8801700000002', email: 'nusrat@example.com', available: true },
    { id: 'do3', name: 'Dr. Imran Kabir', specialty: 'Orthopedics', phone: '+8801700000003', email: 'imran@example.com', available: false },
  ],
  patients: [
    { id: 'pa1', name: 'Karim Uddin', age: 54, gender: 'Male', phone: '+8801800000001', bloodGroup: 'B+', address: 'Mirpur, Dhaka', diagnosis: 'Hypertension' },
    { id: 'pa2', name: 'Sadia Afrin', age: 29, gender: 'Female', phone: '+8801800000002', bloodGroup: 'O+', address: 'Dhanmondi, Dhaka', diagnosis: 'Asthma' },
  ],
  appointments: [
    { id: 'ap1', patientId: 'pa1', doctorId: 'do1', date: '2026-12-22', time: '10:30', status: 'Scheduled', reason: 'Blood pressure follow-up' },
  ],
};

const SCHEMAS = {
  doctors: {
    fields: ['name', 'specialty', 'phone', 'email', 'available'],
    required: ['name', 'specialty'],
  },
  patients: {
    fields: ['name', 'age', 'gender', 'phone', 'bloodGroup', 'address', 'diagnosis'],
    required: ['name', 'age', 'gender', 'phone'],
  },
  appointments: {
    fields: ['patientId', 'doctorId', 'date', 'time', 'status', 'reason'],
    required: ['patientId', 'doctorId', 'date', 'time'],
  },
};

// ---------- storage (JSON file) ----------
function saveDB(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    const db = JSON.parse(JSON.stringify(SEED));
    saveDB(db);
    return db;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

// ---------- helpers ----------
const newId = (prefix) =>
  `${prefix.slice(0, 2)}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function clean(body, fields) {
  const out = {};
  for (const f of fields) {
    const v = body[f];
    if (v === undefined || v === null) continue;
    out[f] = typeof v === 'string' ? v.trim().slice(0, 500) : v;
  }
  return out;
}

function normalize(name, data) {
  if (name === 'patients' && data.age !== undefined) data.age = Number(data.age);
  if (name === 'doctors' && 'available' in data) {
    data.available = data.available === true || data.available === 'true';
  }
  return data;
}

function validate(name, data, db) {
  for (const f of SCHEMAS[name].required) {
    if (data[f] === undefined || data[f] === '') return `${f} is required`;
  }
  if (name === 'patients' && (!Number.isInteger(data.age) || data.age < 0 || data.age > 130)) {
    return 'age must be a whole number between 0 and 130';
  }
  if (name === 'appointments') {
    if (!db.patients.some((p) => p.id === data.patientId)) return 'Unknown patientId';
    if (!db.doctors.some((d) => d.id === data.doctorId)) return 'Unknown doctorId';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) return 'date must be YYYY-MM-DD';
    if (!/^\d{2}:\d{2}$/.test(data.time)) return 'time must be HH:MM';
    if (data.status && !STATUSES.includes(data.status)) return 'Invalid status';
  }
  return null;
}

const nameOf = (list, id) => (list.find((x) => x.id === id) || {}).name || 'Unknown';

function enrich(db, a) {
  const doctor = db.doctors.find((d) => d.id === a.doctorId);
  return {
    ...a,
    patientName: nameOf(db.patients, a.patientId),
    doctorName: doctor ? doctor.name : 'Unknown',
    doctorSpecialty: doctor ? doctor.specialty : '',
  };
}

function labelOf(collection, r) {
  if (collection === 'appointments') {
    return `${r.date} ${r.time}: ${r.patientName} with ${r.doctorName} (${r.status})`;
  }
  if (collection === 'doctors') return `${r.name}, ${r.specialty}`;
  return `${r.name}, ${r.diagnosis || 'no diagnosis recorded'}`;
}

// Keyword search across all records; used for the local results and as AI context fallback.
function searchDB(db, query, limit = 15) {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
  if (!terms.length) return [];
  const hits = [];
  for (const collection of ['patients', 'doctors', 'appointments']) {
    for (const item of db[collection]) {
      const record = collection === 'appointments' ? enrich(db, item) : item;
      const text = Object.values(record).join(' ').toLowerCase();
      const score = terms.filter((t) => text.includes(t)).length;
      if (score) hits.push({ collection, score, record });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

function localAnswer(matches) {
  if (!matches.length) {
    return 'No matching records found. Add ANTHROPIC_API_KEY to enable AI answers.';
  }
  return 'Keyword matches (AI is off):\n' + matches.slice(0, 8).map((m) => `• ${labelOf(m.collection, m.record)}`).join('\n');
}

// ---------- routes ----------
app.get('/api/health', (req, res) => {
  res.json({ ok: true, aiEnabled: Boolean(process.env.ANTHROPIC_API_KEY), adminEnabled: Boolean(ADMIN_PASSWORD) });
});

// ---------- admin auth ----------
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

function requireAuth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!verifyToken(token)) return res.status(401).json({ error: 'Please log in as admin' });
  next();
}

app.post('/api/auth/login', (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin login is not configured on this server' });
  const { username = '', password = '' } = req.body || {};
  if (!safeEqual(username, ADMIN_USERNAME) || !safeEqual(password, ADMIN_PASSWORD)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  res.json({ token: signToken(ADMIN_USERNAME), user: ADMIN_USERNAME });
});

// Everything below this line needs a valid admin token.
app.use('/api', requireAuth);

app.get('/api/stats', (req, res) => {
  const db = loadDB();
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = db.appointments
    .filter((a) => a.status === 'Scheduled')
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
    .slice(0, 5)
    .map((a) => enrich(db, a));
  res.json({
    patients: db.patients.length,
    doctors: db.doctors.length,
    appointments: db.appointments.length,
    today: db.appointments.filter((a) => a.date === today).length,
    upcoming,
  });
});

for (const name of Object.keys(SCHEMAS)) {
  const { fields } = SCHEMAS[name];

  app.get(`/api/${name}`, (req, res) => {
    const db = loadDB();
    res.json(name === 'appointments' ? db.appointments.map((a) => enrich(db, a)) : db[name]);
  });

  app.post(`/api/${name}`, (req, res) => {
    const db = loadDB();
    const data = normalize(name, clean(req.body || {}, fields));
    if (name === 'appointments') data.status ??= 'Scheduled';
    if (name === 'doctors') data.available ??= true;
    const err = validate(name, data, db);
    if (err) return res.status(400).json({ error: err });
    const item = { id: newId(name), ...data, createdAt: new Date().toISOString() };
    db[name].push(item);
    saveDB(db);
    res.status(201).json(item);
  });

  app.put(`/api/${name}/:id`, (req, res) => {
    const db = loadDB();
    const idx = db[name].findIndex((x) => x.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Not found' });
    const data = normalize(name, clean(req.body || {}, fields));
    const merged = { ...db[name][idx], ...data };
    const err = validate(name, merged, db);
    if (err) return res.status(400).json({ error: err });
    db[name][idx] = { ...merged, updatedAt: new Date().toISOString() };
    saveDB(db);
    res.json(db[name][idx]);
  });

  app.delete(`/api/${name}/:id`, (req, res) => {
    const db = loadDB();
    const before = db[name].length;
    db[name] = db[name].filter((x) => x.id !== req.params.id);
    if (db[name].length === before) return res.status(404).json({ error: 'Not found' });
    saveDB(db);
    res.json({ ok: true });
  });
}

const SYSTEM_PROMPT = `You are the AI search assistant for a hospital management system.
Answer using ONLY the hospital records provided. If the records do not contain the answer, say so.
Be concise. When listing people or appointments, name them and give the relevant dates.
Never invent records. Give administrative information only, not medical advice.`;

app.post('/api/ai/ask', async (req, res) => {
  const question = String(req.body?.question || '').trim().slice(0, 1000);
  if (!question) return res.status(400).json({ error: 'question is required' });

  const db = loadDB();
  const matches = searchDB(db, question);
  const sources = matches.slice(0, 8).map((m) => ({
    collection: m.collection,
    id: m.record.id,
    label: labelOf(m.collection, m.record),
  }));

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.json({ aiEnabled: false, answer: localAnswer(matches), sources });
  }

  // Send the full dataset when it is small; otherwise only the keyword matches.
  const full = JSON.stringify({
    patients: db.patients,
    doctors: db.doctors,
    appointments: db.appointments.map((a) => enrich(db, a)),
  });
  const context = full.length <= 40000 ? full : JSON.stringify(matches.map((m) => m.record));

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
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

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`MediCare HMS running on http://localhost:${port}`));
}

module.exports = app;
