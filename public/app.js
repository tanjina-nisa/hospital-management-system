const $app = document.getElementById('app');
const STATUSES = ['Scheduled', 'Completed', 'Cancelled'];
const FORM_TO_API = { patient: 'patients', doctor: 'doctors', appointment: 'appointments' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const TOKEN_KEY = 'hms_token';

async function api(path, { method = 'GET', body } = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    sessionStorage.removeItem(TOKEN_KEY);
    render();
  }
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function loginView() {
  return `<h2>Admin login</h2>
    <p class="muted">Sign in to view and manage patients, doctors and appointments.</p>
    <form class="form-box" data-form="login">
      <div class="grid">
        ${field('Username *', '<input name="username" required autocomplete="username">')}
        ${field('Password *', '<input name="password" type="password" required autocomplete="current-password">')}
      </div>
      <button type="submit">Sign in</button>
    </form>`;
}

async function login(form) {
  try {
    const r = await api('/auth/login', {
      method: 'POST',
      body: { username: form.username.value, password: form.password.value },
    });
    sessionStorage.setItem(TOKEN_KEY, r.token);
    toast(`Welcome, ${r.user}`);
    render();
  } catch (err) {
    toast(err.message, true);
  }
}

function toast(msg, isError = false) {
  const t = document.createElement('div');
  t.className = `toast${isError ? ' err' : ''}`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

const stat = (label, value) => `<div class="card"><div class="num">${esc(value)}</div><div>${esc(label)}</div></div>`;
const field = (label, input) => `<label>${label}${input}</label>`;
const emptyRow = (cols) => `<tr><td colspan="${cols}" class="muted">No records yet</td></tr>`;
const options = (list, label) => list.map((x) => `<option value="${esc(x.id)}">${esc(label(x))}</option>`).join('');
const formBox = (id, inner, btn) => `<form class="form-box" data-form="${id}">${inner}<button type="submit">${btn}</button></form>`;

function apptTable(list, editable) {
  const rows = list.map((a) => `
    <tr>
      <td>${esc(a.date)}</td>
      <td>${esc(a.time)}</td>
      <td>${esc(a.patientName)}</td>
      <td>${esc(a.doctorName)}<br><small class="muted">${esc(a.doctorSpecialty || '')}</small></td>
      <td>${esc(a.reason)}</td>
      <td>${editable
        ? `<select data-status="${esc(a.id)}">${STATUSES.map((s) => `<option ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`
        : esc(a.status)}</td>
      ${editable ? `<td><button class="danger" data-del="appointments" data-id="${esc(a.id)}">Delete</button></td>` : ''}
    </tr>`).join('');
  const cols = editable ? 7 : 6;
  return `<table>
    <thead><tr><th>Date</th><th>Time</th><th>Patient</th><th>Doctor</th><th>Reason</th><th>Status</th>${editable ? '<th></th>' : ''}</tr></thead>
    <tbody>${rows || emptyRow(cols)}</tbody>
  </table>`;
}

const views = {
  async dashboard() {
    const s = await api('/stats');
    return `<h2>Dashboard</h2>
      <div class="cards">
        ${stat('Patients', s.patients)}
        ${stat('Doctors', s.doctors)}
        ${stat('Appointments', s.appointments)}
        ${stat("Today's appointments", s.today)}
      </div>
      <h3>Upcoming appointments</h3>
      ${apptTable(s.upcoming, false)}`;
  },

  async patients() {
    const list = await api('/patients');
    const rows = list.map((p) => `
      <tr>
        <td>${esc(p.name)}</td><td>${esc(p.age)}</td><td>${esc(p.gender)}</td>
        <td>${esc(p.phone)}</td><td>${esc(p.bloodGroup)}</td><td>${esc(p.diagnosis)}</td>
        <td><button class="danger" data-del="patients" data-id="${esc(p.id)}">Delete</button></td>
      </tr>`).join('');
    return `<h2>Patients</h2>
      ${formBox('patient', `<div class="grid">
        ${field('Name *', '<input name="name" required>')}
        ${field('Age *', '<input name="age" type="number" min="0" max="130" required>')}
        ${field('Gender *', '<select name="gender"><option>Male</option><option>Female</option><option>Other</option></select>')}
        ${field('Phone *', '<input name="phone" required>')}
        ${field('Blood group', '<input name="bloodGroup" placeholder="e.g. O+">')}
        ${field('Address', '<input name="address">')}
        ${field('Diagnosis', '<input name="diagnosis">')}
      </div>`, 'Add patient')}
      <table>
        <thead><tr><th>Name</th><th>Age</th><th>Gender</th><th>Phone</th><th>Blood</th><th>Diagnosis</th><th></th></tr></thead>
        <tbody>${rows || emptyRow(7)}</tbody>
      </table>`;
  },

  async doctors() {
    const list = await api('/doctors');
    const rows = list.map((d) => `
      <tr>
        <td>${esc(d.name)}</td><td>${esc(d.specialty)}</td><td>${esc(d.phone)}</td><td>${esc(d.email)}</td>
        <td>${d.available ? 'Yes' : 'No'}</td>
        <td><button class="danger" data-del="doctors" data-id="${esc(d.id)}">Delete</button></td>
      </tr>`).join('');
    return `<h2>Doctors</h2>
      ${formBox('doctor', `<div class="grid">
        ${field('Name *', '<input name="name" required>')}
        ${field('Specialty *', '<input name="specialty" required>')}
        ${field('Phone', '<input name="phone">')}
        ${field('Email', '<input name="email" type="email">')}
        ${field('Available', '<select name="available"><option value="true">Yes</option><option value="false">No</option></select>')}
      </div>`, 'Add doctor')}
      <table>
        <thead><tr><th>Name</th><th>Specialty</th><th>Phone</th><th>Email</th><th>Available</th><th></th></tr></thead>
        <tbody>${rows || emptyRow(6)}</tbody>
      </table>`;
  },

  async appointments() {
    const [appts, patients, doctors] = await Promise.all([
      api('/appointments'), api('/patients'), api('/doctors'),
    ]);
    return `<h2>Appointments</h2>
      ${formBox('appointment', `<div class="grid">
        ${field('Patient *', `<select name="patientId" required><option value="">Select patient</option>${options(patients, (p) => p.name)}</select>`)}
        ${field('Doctor *', `<select name="doctorId" required><option value="">Select doctor</option>${options(doctors, (d) => `${d.name} (${d.specialty})`)}</select>`)}
        ${field('Date *', '<input type="date" name="date" required>')}
        ${field('Time *', '<input type="time" name="time" required>')}
        ${field('Reason', '<input name="reason">')}
      </div>`, 'Book appointment')}
      ${apptTable(appts, true)}`;
  },

  ai() {
    return `<h2>AI Search</h2>
      <p class="muted">Ask in plain English, for example "Which patients have asthma?" or "What appointments does Dr. Rahman Hossain have?"</p>
      <form class="ai-form" data-form="ai">
        <input name="question" placeholder="Ask about patients, doctors or appointments..." required>
        <button type="submit">Ask AI</button>
      </form>
      <div id="ai-result"></div>`;
  },
};

async function askAI(form) {
  const out = document.getElementById('ai-result');
  const question = form.question.value.trim();
  out.innerHTML = '<p class="muted">Searching records...</p>';
  try {
    const r = await api('/ai/ask', { method: 'POST', body: { question } });
    out.innerHTML = `
      <div class="answer">${esc(r.answer).replace(/\n/g, '<br>')}</div>
      ${r.warning ? `<p class="err">${esc(r.warning)}</p>` : ''}
      ${r.sources.length ? `<h4>Matched records</h4><ul>${r.sources.map((s) => `<li><span class="tag">${esc(s.collection)}</span> ${esc(s.label)}</li>`).join('')}</ul>` : ''}
      <p class="muted">${r.aiEnabled ? 'Answered by Claude from your hospital records.' : 'AI key not set: showing keyword results only.'}</p>`;
  } catch (err) {
    out.innerHTML = `<p class="err">${esc(err.message)}</p>`;
  }
}

document.addEventListener('submit', async (e) => {
  const form = e.target;
  const kind = form.dataset.form;
  if (!kind) return;
  e.preventDefault();
  if (kind === 'login') return login(form);
  if (kind === 'ai') return askAI(form);
  try {
    await api(`/${FORM_TO_API[kind]}`, { method: 'POST', body: Object.fromEntries(new FormData(form)) });
    toast('Saved');
    render();
  } catch (err) {
    toast(err.message, true);
  }
});

document.addEventListener('click', async (e) => {
  if (e.target.closest('#logout')) {
    sessionStorage.removeItem(TOKEN_KEY);
    toast('Logged out');
    render();
    return;
  }
  const btn = e.target.closest('[data-del]');
  if (!btn || !confirm('Delete this record?')) return;
  try {
    await api(`/${btn.dataset.del}/${btn.dataset.id}`, { method: 'DELETE' });
    toast('Deleted');
    render();
  } catch (err) {
    toast(err.message, true);
  }
});

document.addEventListener('change', async (e) => {
  const sel = e.target.closest('[data-status]');
  if (!sel) return;
  try {
    await api(`/appointments/${sel.dataset.status}`, { method: 'PUT', body: { status: sel.value } });
    toast('Status updated');
  } catch (err) {
    toast(err.message, true);
    render();
  }
});

async function render() {
  const current = location.hash.slice(1) || 'dashboard';
  const key = views[current] ? current : 'dashboard';
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === key));
  document.getElementById('logout').hidden = !sessionStorage.getItem(TOKEN_KEY);
  if (!sessionStorage.getItem(TOKEN_KEY)) {
    $app.innerHTML = loginView();
    return;
  }
  try {
    $app.innerHTML = await views[key]();
  } catch (err) {
    $app.innerHTML = `<p class="err">Could not load: ${esc(err.message)}</p>`;
  }
}

api('/health')
  .then((h) => {
    document.getElementById('ai-status').textContent = h.aiEnabled ? 'AI search: on' : 'AI search: keyword mode';
  })
  .catch(() => {});

window.addEventListener('hashchange', render);
render();
