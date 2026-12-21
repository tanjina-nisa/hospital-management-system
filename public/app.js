'use strict';

/* ==========================================================================
   MediCare HMS: staff portal
   Vanilla JS single-page app. All server data is escaped before rendering.
   ========================================================================== */

const TOKEN_KEY = 'hms_token';
const TZ = 'Asia/Dhaka';
const DAY_ORDER = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const STATUSES = ['Scheduled', 'Completed', 'Cancelled', 'No-show'];
const PAYMENT_METHODS = ['Cash', 'Card', 'Mobile banking', 'Insurance'];
const GENDERS = ['Male', 'Female', 'Other'];
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const DEPARTMENTS = ['Cardiology', 'Pediatrics', 'Orthopedics', 'General Medicine', 'Gynecology',
  'Neurology', 'Dermatology', 'ENT', 'Ophthalmology', 'Emergency'];

const state = {
  patients: { q: '', page: 1 },
  doctors: { q: '', department: '', page: 1 },
  appointments: { date: todayStr(), status: '', doctorId: '', page: 1 },
  invoices: { status: '', page: 1 },
  audit: { page: 1 },
};

/* ---------- utilities ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const $ = (sel, root = document) => root.querySelector(sel);
const money = (n) => `৳ ${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const slug = (s) => String(s || '').toLowerCase().replace(/\s+/g, '-');
const initials = (name) => String(name || '?').split(/\s+/).filter((w) => !/^dr\.?$/i.test(w)).slice(0, 2)
  .map((w) => w[0]).join('').toUpperCase();

function todayStr() {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ });
}

function nowHour() {
  return Number(new Date().toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }));
}

function fmtDate(isoDate) {
  if (!isoDate) return '';
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-GB', {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
}

function fmtDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

const badge = (status) => `<span class="badge ${slug(status)}">${esc(status)}</span>`;

function toast(message, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function readForm(form) {
  const data = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox' && el.name === 'available') data[el.name] = el.checked;
    else if (el.type === 'checkbox') {
      data[el.name] ||= [];
      if (el.checked) data[el.name].push(el.value);
    } else data[el.name] = el.value;
  }
  return data;
}

function pager(data, key) {
  if (!data || data.total === 0) return '';
  const from = (data.page - 1) * data.limit + 1;
  const to = Math.min(data.page * data.limit, data.total);
  return `<div class="pager">
    <span>Showing ${from}–${to} of ${data.total}</span>
    <div class="row">
      <button class="btn btn-secondary btn-sm" data-action="page" data-key="${key}" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>Previous</button>
      <span>Page ${data.page} of ${data.pages}</span>
      <button class="btn btn-secondary btn-sm" data-action="page" data-key="${key}" data-page="${data.page + 1}" ${data.page >= data.pages ? 'disabled' : ''}>Next</button>
    </div>
  </div>`;
}

const empty = (title, text) => `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;

/* ---------- API ---------- */
async function api(path, { method = 'GET', body, raw = false } = {}) {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (raw) {
    if (!res.ok) throw new Error('Export failed');
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    sessionStorage.removeItem(TOKEN_KEY);
    toast('Your session has expired. Please sign in again.', 'err');
    render();
    throw new Error('Session expired');
  }
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

/* ---------- modal & confirm ---------- */
function openModal({ title, body, submitLabel = 'Save', form = '', id = '', sm = false, footer = null }) {
  const html = `<div class="modal-backdrop" data-backdrop>
    <div class="modal ${sm ? 'sm' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header><h2>${esc(title)}</h2>
        <button type="button" class="x" data-action="close-modal" aria-label="Close">×</button></header>
      <form class="modal-form" data-form="${esc(form)}" data-id="${esc(id)}">
        <div class="body">${body}<div class="form-error" role="alert"></div></div>
        <footer>${footer ?? `<button type="button" class="btn btn-secondary" data-action="close-modal">Cancel</button>
          <button type="submit" class="btn">${esc(submitLabel)}</button>`}</footer>
      </form>
    </div></div>`;
  document.body.insertAdjacentHTML('beforeend', html);
  const backdrop = document.body.lastElementChild;
  const first = backdrop.querySelector('input, select, textarea');
  if (first) first.focus();
  return backdrop;
}

const topModal = () => {
  const all = document.querySelectorAll('.modal-backdrop');
  return all[all.length - 1] || null;
};

function closeModal(el) {
  (el?.closest?.('.modal-backdrop') || topModal())?.remove();
}

function confirmBox(message, { title = 'Please confirm', label = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const backdrop = openModal({
      title,
      sm: true,
      body: `<p style="margin:0">${esc(message)}</p>`,
      footer: `<button type="button" class="btn btn-secondary" data-confirm="no">Cancel</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : ''}" data-confirm="yes">${esc(label)}</button>`,
    });
    backdrop.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-confirm]');
      if (!btn) return;
      const ok = btn.dataset.confirm === 'yes';
      backdrop.remove();
      resolve(ok);
    }, { once: true });
  });
}

/* ==========================================================================
   Views
   ========================================================================== */

const routes = {
  dashboard: { title: 'Dashboard', nav: 'dashboard', render: viewDashboard },
  patients: { title: 'Patients', nav: 'patients', render: viewPatients },
  patient: { title: 'Patient record', nav: 'patients', render: viewPatientDetail },
  appointments: { title: 'Appointments', nav: 'appointments', render: viewAppointments },
  doctors: { title: 'Doctors', nav: 'doctors', render: viewDoctors },
  billing: { title: 'Billing', nav: 'billing', render: viewBilling },
  ai: { title: 'AI search', nav: 'ai', render: viewAI },
  audit: { title: 'Audit log', nav: 'audit', render: viewAudit },
};

function parseRoute() {
  const [name = 'dashboard', id] = location.hash.replace(/^#\/?/, '').split('/');
  if (name === 'patients' && id) return { name: 'patient', id };
  return { name: routes[name] ? name : 'dashboard', id };
}

function shell(route) {
  const nav = (key, label, group) => `<a href="#/${key}" class="${route.nav === key ? 'active' : ''}">${esc(label)}</a>`;
  return `<div class="app">
    <aside class="sidebar">
      <a class="brand" href="#/dashboard" title="Go to dashboard"><span class="brand-mark">+</span>
        <div><div class="brand-name">MediCare HMS</div><div class="brand-sub">Staff portal</div></div></a>
      <div class="nav-group"><div class="nav-label">Overview</div><nav class="nav">${nav('dashboard', 'Dashboard')}</nav></div>
      <div class="nav-group"><div class="nav-label">Clinic</div><nav class="nav">
        ${nav('patients', 'Patients')}${nav('appointments', 'Appointments')}${nav('doctors', 'Doctors')}</nav></div>
      <div class="nav-group"><div class="nav-label">Finance</div><nav class="nav">${nav('billing', 'Billing & invoices')}</nav></div>
      <div class="nav-group"><div class="nav-label">Tools</div><nav class="nav">
        ${nav('ai', 'AI search')}${nav('audit', 'Audit log')}</nav></div>
      <div class="sidebar-foot">
        <div class="who"><div class="avatar" id="who-avatar">A</div><div><div id="who-name">Admin</div><small>Administrator</small></div></div>
        <button class="btn-ghost link-btn" data-action="logout" style="background:none">Sign out</button>
      </div>
    </aside>
    <div class="main">
      <header class="topbar">
        <div><div class="crumbs" id="crumbs"></div><h1 id="page-title"></h1></div>
        <div class="topbar-actions" id="topbar-actions"></div>
      </header>
      <div class="content" id="content"><div class="empty">Loading…</div></div>
    </div>
  </div>`;
}

async function render() {
  if (!sessionStorage.getItem(TOKEN_KEY)) return renderLogin();
  const route = parseRoute();
  const def = routes[route.name];
  document.title = `${def.title} | MediCare HMS`;
  $('#root').innerHTML = shell({ nav: def.nav, name: route.name });
  const user = sessionStorage.getItem('hms_user') || 'Admin';
  $('#who-name').textContent = user;
  $('#who-avatar').textContent = user[0].toUpperCase();
  try {
    await def.render(route.id);
  } catch (err) {
    if (err.message !== 'Session expired') {
      $('#content').innerHTML = `<div class="card"><h2>Something went wrong</h2><p class="muted">${esc(err.message)}</p></div>`;
    }
  }
}

function setHeader(title, crumbs = 'MediCare HMS', actions = '') {
  $('#page-title').textContent = title;
  $('#crumbs').textContent = crumbs;
  $('#topbar-actions').innerHTML = actions;
}

/* ---------- login ---------- */
function renderLogin() {
  document.title = 'Staff sign in | MediCare HMS';
  $('#root').innerHTML = `<div class="login-page">
    <section class="login-hero">
      <div class="brand" style="padding:0"><span class="brand-mark">+</span>
        <div><div class="brand-name">MediCare HMS</div><div class="brand-sub">Hospital Management System</div></div></div>
      <h1>Clinic operations, from registration to billing.</h1>
      <p>Patients, doctors, scheduling and invoicing in one secure workspace, with AI-assisted search across your records.</p>
      <ul>
        <li>Conflict-checked appointment booking with live slot availability</li>
        <li>Clinical notes, prescriptions and printable invoices</li>
        <li>Full audit trail of every change</li>
      </ul>
    </section>
    <section class="login-card-wrap">
      <div class="card login-card">
        <h2>Staff sign in</h2>
        <p class="muted" style="margin:6px 0 0">Enter your administrator credentials to continue.</p>
        <form class="stack" data-form="login">
          <label class="field"><span>Username</span>
            <input name="username" required autocomplete="username" value="admin"></label>
          <label class="field"><span>Password</span>
            <input name="password" type="password" required autocomplete="current-password"></label>
          <div class="form-error" role="alert"></div>
          <button class="btn btn-block" type="submit">Sign in</button>
        </form>
        <p class="small muted" style="margin-top:18px">
          <a href="/">← Back to MediCare HMS home</a></p>
      </div>
    </section>
  </div>`;
  $('[name="password"]')?.focus();
}

/* ---------- dashboard ---------- */
async function viewDashboard() {
  setHeader('Dashboard', `${fmtDate(todayStr())}`, `<button class="btn btn-secondary" data-action="go" data-to="#/appointments">Today's schedule</button>
    <button class="btn" data-action="new-appointment">New appointment</button>`);
  const d = await api('/dashboard');
  const statusTotal = Object.values(d.byStatus).reduce((a, b) => a + b, 0) || 1;
  const maxLoad = Math.max(1, ...d.doctorLoad.map((x) => x.upcomingWeek));
  const greeting = nowHour() < 12 ? 'morning' : nowHour() < 17 ? 'afternoon' : 'evening';
  const statusColor = { Scheduled: 'var(--info)', Completed: 'var(--ok)', Cancelled: '#94a3b8', 'No-show': 'var(--warn)' };

  $('#content').innerHTML = `
    <div class="page-head">
      <div><h2>Good ${greeting}</h2><p>Here is the clinic at a glance.</p></div>
    </div>
    <div class="grid-kpi">
      <div class="card kpi"><div class="label">Registered patients</div><div class="value">${d.totals.patients}</div>
        <div class="hint">${d.totals.doctors} doctors on staff</div></div>
      <div class="card kpi"><div class="label">Today's appointments</div><div class="value">${d.today}</div>
        <div class="hint">Excludes cancelled</div></div>
      <div class="card kpi"><div class="label">Revenue this month</div><div class="value">${money(d.revenueThisMonth)}</div>
        <div class="hint">From paid invoices</div></div>
      <div class="card kpi"><div class="label">Outstanding balance</div><div class="value">${money(d.unpaid.amount)}</div>
        <div class="hint">${d.unpaid.count} unpaid invoice${d.unpaid.count === 1 ? '' : 's'}</div></div>
    </div>
    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h2>Upcoming appointments</h2><a href="#/appointments" class="small">View all →</a></div>
        ${d.upcoming.length ? `<div class="table-wrap"><table>
          <thead><tr><th>When</th><th>Patient</th><th>Doctor</th><th>Status</th></tr></thead>
          <tbody>${d.upcoming.map((a) => `<tr>
            <td><div class="person"><strong>${esc(fmtDate(a.date))}</strong><small>${esc(a.time)}</small></div></td>
            <td><a href="#/patients/${esc(a.patientId)}">${esc(a.patientName)}</a></td>
            <td><div class="person">${esc(a.doctorName)}<small>${esc(a.doctorDepartment)}</small></div></td>
            <td>${badge(a.status)}</td></tr>`).join('')}</tbody></table></div>`
          : empty('No upcoming appointments', 'Book the next appointment to see it here.')}
      </div>
      <div class="stack">
        <div class="card"><div class="card-head"><h2>Appointments by status</h2><span class="muted small">${Object.values(d.byStatus).reduce((a, b) => a + b, 0)} total</span></div>
          <div class="bars">${Object.entries(d.byStatus).map(([k, v]) => `
            <div class="bar-row"><span>${esc(k)}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${(v / statusTotal) * 100}%;background:${statusColor[k]}"></div></div>
              <span class="val">${v}</span></div>`).join('')}</div>
        </div>
        <div class="card"><div class="card-head"><h2>Doctor workload</h2><span class="muted small">Next 7 days</span></div>
          <div class="bars">${d.doctorLoad.map((x) => `
            <div class="bar-row"><span title="${esc(x.department)}">${esc(x.name.replace('Dr. ', 'Dr '))}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${(x.upcomingWeek / maxLoad) * 100}%"></div></div>
              <span class="val">${x.upcomingWeek}</span></div>`).join('')}</div>
        </div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Recent activity</h2><a href="#/audit" class="small">Audit log →</a></div>
      ${d.recentActivity.length ? `<ul class="timeline">${d.recentActivity.map((e) => `
        <li><span>${esc(e.summary)}</span><span class="when">${esc(e.user)} · ${esc(fmtDateTime(e.at))}</span></li>`).join('')}</ul>`
        : '<p class="muted">No activity yet.</p>'}
    </div>`;
}

/* ---------- patients ---------- */
async function viewPatients() {
  setHeader('Patients', 'Clinic', `<button class="btn btn-secondary" data-action="export" data-collection="patients">Export CSV</button>
    <button class="btn" data-action="new-patient">Register patient</button>`);
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar">
      <input class="search" type="search" placeholder="Search by name, MRN, phone, email or diagnosis" value="${esc(state.patients.q)}" data-filter="patients-q" aria-label="Search patients">
    </div>
    <div id="list"></div></div>`;
  await loadPatients();
}

async function loadPatients() {
  const s = state.patients;
  const data = await api(`/patients?q=${encodeURIComponent(s.q)}&page=${s.page}&limit=15`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>MRN</th><th>Patient</th><th>Phone</th><th>Blood</th><th>Diagnosis</th><th class="num">Actions</th></tr></thead>
    <tbody>${data.items.map((p) => `<tr>
      <td class="mono">${esc(p.mrn)}</td>
      <td><div class="person"><a href="#/patients/${esc(p.id)}"><strong>${esc(p.name)}</strong></a>
        <small>${esc(p.gender)} · ${p.age} yrs</small></div></td>
      <td>${esc(p.phone)}</td>
      <td>${esc(p.bloodGroup || '—')}</td>
      <td>${esc(p.diagnosis || '—')}</td>
      <td class="num"><div class="actions">
        <a class="btn btn-secondary btn-sm" href="#/patients/${esc(p.id)}">View</a>
        <button class="btn btn-secondary btn-sm" data-action="edit-patient" data-id="${esc(p.id)}">Edit</button>
        <button class="btn btn-danger btn-sm" data-action="delete-patient" data-id="${esc(p.id)}" data-name="${esc(p.name)}">Delete</button>
      </div></td></tr>`).join('')}</tbody></table></div>${pager(data, 'patients')}`
    : empty('No patients found', s.q ? 'Try a different search.' : 'Register the first patient to get started.');
}

const patientFields = (p = {}) => `<div class="form-grid">
  <label class="field"><span>Full name *</span><input name="name" required value="${esc(p.name)}" maxlength="120"></label>
  <label class="field"><span>Date of birth *</span><input name="dob" type="date" required value="${esc(p.dob)}" max="${todayStr()}"></label>
  <label class="field"><span>Gender *</span><select name="gender" required>${GENDERS.map((g) => `<option ${p.gender === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
  <label class="field"><span>Blood group</span><select name="bloodGroup"><option value="">Unknown</option>${BLOOD_GROUPS.map((b) => `<option ${p.bloodGroup === b ? 'selected' : ''}>${b}</option>`).join('')}</select></label>
  <label class="field"><span>Phone *</span><input name="phone" required value="${esc(p.phone)}" placeholder="+8801XXXXXXXXX"></label>
  <label class="field"><span>Email</span><input name="email" type="email" value="${esc(p.email)}"></label>
  <label class="field full"><span>Address</span><input name="address" value="${esc(p.address)}"></label>
  <label class="field"><span>Emergency contact</span><input name="emergencyName" value="${esc(p.emergencyName)}"></label>
  <label class="field"><span>Emergency phone</span><input name="emergencyPhone" value="${esc(p.emergencyPhone)}"></label>
  <label class="field"><span>Known allergies</span><input name="allergies" value="${esc(p.allergies)}" placeholder="e.g. Penicillin"></label>
  <label class="field"><span>Current diagnosis</span><input name="diagnosis" value="${esc(p.diagnosis)}"></label>
</div>`;

async function openPatientForm(id) {
  const p = id ? (await api(`/patients/${id}`)).patient : {};
  openModal({
    title: id ? `Edit ${p.name}` : 'Register new patient',
    body: patientFields(p),
    submitLabel: id ? 'Save changes' : 'Register patient',
    form: 'patient',
    id: id || '',
  });
}

/* ---------- patient record ---------- */
async function viewPatientDetail(id) {
  const data = await api(`/patients/${encodeURIComponent(id)}`);
  const p = data.patient;
  setHeader(p.name, `Patients / ${p.mrn}`, `<button class="btn btn-secondary" data-action="edit-patient" data-id="${esc(p.id)}">Edit</button>
    <button class="btn" data-action="new-appointment" data-patient="${esc(p.id)}">Book appointment</button>
    <button class="btn btn-secondary" data-action="new-invoice" data-patient="${esc(p.id)}">New invoice</button>`);
  const fields = [
    ['MRN', p.mrn], ['Age / gender', `${p.age} yrs · ${p.gender}`], ['Date of birth', fmtDate(p.dob)],
    ['Blood group', p.bloodGroup || '—'], ['Phone', p.phone], ['Email', p.email || '—'],
    ['Address', p.address || '—'], ['Emergency contact', p.emergencyName ? `${p.emergencyName} (${p.emergencyPhone})` : '—'],
    ['Allergies', p.allergies || 'None recorded'], ['Diagnosis', p.diagnosis || '—'],
  ];
  $('#content').innerHTML = `
    <div class="card"><div class="card-head"><h2>Demographics & medical summary</h2></div>
      <dl class="detail-grid">${fields.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></div>
    <div class="card"><div class="card-head"><h2>Appointments</h2><span class="muted small">${data.appointments.length} total</span></div>
      ${data.appointments.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Date & time</th><th>Doctor</th><th>Reason</th><th>Diagnosis / prescription</th><th>Status</th></tr></thead>
        <tbody>${data.appointments.map((a) => `<tr>
          <td>${esc(fmtDate(a.date))} <span class="muted">${esc(a.time)}</span></td>
          <td>${esc(a.doctorName)}<div class="muted small">${esc(a.doctorDepartment)}</div></td>
          <td>${esc(a.reason || '—')}</td>
          <td>${a.diagnosis ? `<strong>${esc(a.diagnosis)}</strong><div class="small muted">${esc(a.prescription || '')}</div>` : '—'}</td>
          <td>${badge(a.status)}</td></tr>`).join('')}</tbody></table></div>`
        : empty('No appointments yet', 'Book the first appointment for this patient.')}
    </div>
    <div class="card"><div class="card-head"><h2>Invoices</h2></div>
      ${data.invoices.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Invoice</th><th>Issued</th><th class="num">Total</th><th>Status</th></tr></thead>
        <tbody>${data.invoices.map((i) => `<tr>
          <td class="mono">${esc(i.number)}</td><td>${esc(fmtDateTime(i.createdAt))}</td>
          <td class="num">${money(i.total)}</td><td>${badge(i.status)}</td></tr>`).join('')}</tbody></table></div>`
        : empty('No invoices', 'Invoices appear here once issued.')}
    </div>`;
}

/* ---------- doctors ---------- */
async function viewDoctors() {
  setHeader('Doctors', 'Clinic', `<button class="btn" data-action="new-doctor">Add doctor</button>`);
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar">
      <input class="search" type="search" placeholder="Search doctors or specialties" value="${esc(state.doctors.q)}" data-filter="doctors-q" aria-label="Search doctors">
      <select data-filter="doctors-dept" style="max-width:220px" aria-label="Department">
        <option value="">All departments</option>
        ${DEPARTMENTS.map((d) => `<option ${state.doctors.department === d ? 'selected' : ''}>${d}</option>`).join('')}
      </select>
    </div>
    <div id="list"></div></div>`;
  await loadDoctors();
}

async function loadDoctors() {
  const s = state.doctors;
  const data = await api(`/doctors?q=${encodeURIComponent(s.q)}&department=${encodeURIComponent(s.department)}&limit=50`);
  $('#list').innerHTML = data.total ? `<div class="doctor-grid">${data.items.map((d) => `
    <div class="card doctor-card">
      <div class="top"><div class="avatar">${esc(initials(d.name))}</div>
        <div class="person"><strong>${esc(d.name)}</strong><small>${esc(d.qualification || '')}</small></div>
        <span class="spacer"></span>${d.available ? badge('Available') : '<span class="badge leave">On leave</span>'}</div>
      <dl class="meta">
        <dt>Department</dt><dd>${esc(d.department)}</dd>
        <dt>Consultation fee</dt><dd>${money(d.fee)}</dd>
        <dt>Working days</dt><dd>${esc(DAY_ORDER.filter((x) => d.workDays.includes(x)).join(', '))}</dd>
        <dt>Hours</dt><dd>${esc(d.startTime)} – ${esc(d.endTime)}</dd>
        <dt>Contact</dt><dd>${esc(d.phone || '—')}</dd>
      </dl>
      <div class="actions">
        <button class="btn btn-secondary btn-sm" data-action="edit-doctor" data-id="${esc(d.id)}">Edit</button>
        <button class="btn btn-danger btn-sm" data-action="delete-doctor" data-id="${esc(d.id)}" data-name="${esc(d.name)}">Remove</button>
      </div>
    </div>`).join('')}</div>${pager(data, 'doctors')}`
    : empty('No doctors found', 'Adjust the search or add a doctor.');
}

async function openDoctorForm(id) {
  const d = id ? (await api('/doctors?limit=100')).items.find((x) => x.id === id) || {} : { workDays: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu'], startTime: '09:00', endTime: '17:00', available: true };
  const deptList = [...new Set([...DEPARTMENTS, d.department].filter(Boolean))];
  openModal({
    title: id ? `Edit ${d.name}` : 'Add doctor',
    submitLabel: id ? 'Save changes' : 'Add doctor',
    form: 'doctor',
    id: id || '',
    body: `<div class="form-grid">
      <label class="field full"><span>Full name *</span><input name="name" required value="${esc(d.name)}"></label>
      <label class="field"><span>Department *</span><select name="department" required>
        ${deptList.map((x) => `<option ${d.department === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label class="field"><span>Qualification</span><input name="qualification" value="${esc(d.qualification)}" placeholder="MBBS, MD"></label>
      <label class="field"><span>Consultation fee (৳) *</span><input name="fee" type="number" min="0" step="50" required value="${esc(d.fee ?? 800)}"></label>
      <label class="field"><span>Phone</span><input name="phone" value="${esc(d.phone)}"></label>
      <label class="field full"><span>Email</span><input name="email" type="email" value="${esc(d.email)}"></label>
      <div class="field full"><span>Working days *</span>
        <div class="checks">${DAY_ORDER.map((x) => `<label class="check"><input type="checkbox" name="workDays" value="${x}" ${d.workDays?.includes(x) ? 'checked' : ''}>${x}</label>`).join('')}</div>
      </div>
      <label class="field"><span>Shift starts *</span><input name="startTime" type="time" required value="${esc(d.startTime || '09:00')}"></label>
      <label class="field"><span>Shift ends *</span><input name="endTime" type="time" required value="${esc(d.endTime || '17:00')}"></label>
      <label class="check full" style="width:fit-content"><input type="checkbox" name="available" ${d.available !== false ? 'checked' : ''}> Accepting new appointments</label>
    </div>`,
  });
}

/* ---------- appointments ---------- */
async function viewAppointments() {
  const s = state.appointments;
  setHeader('Appointments', 'Clinic', `<button class="btn btn-secondary" data-action="export" data-collection="appointments">Export CSV</button>
    <button class="btn" data-action="new-appointment">Book appointment</button>`);
  const doctors = (await api('/doctors?limit=100')).items;
  $('#content').innerHTML = `<div class="card">
    <div class="toolbar">
      <input type="date" value="${esc(s.date)}" data-filter="appt-date" aria-label="Date" style="max-width:180px">
      <button class="btn btn-secondary btn-sm" data-action="appt-today">Today</button>
      <select data-filter="appt-status" aria-label="Status" style="max-width:180px">
        <option value="">All statuses</option>${STATUSES.map((x) => `<option ${s.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
      <select data-filter="appt-doctor" aria-label="Doctor" style="max-width:240px">
        <option value="">All doctors</option>${doctors.map((d) => `<option value="${esc(d.id)}" ${s.doctorId === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
    </div>
    <div id="list"></div></div>`;
  await loadAppointments();
}

async function loadAppointments() {
  const s = state.appointments;
  const qs = new URLSearchParams({ page: s.page, limit: 50 });
  if (s.date) qs.set('date', s.date);
  if (s.status) qs.set('status', s.status);
  if (s.doctorId) qs.set('doctorId', s.doctorId);
  const data = await api(`/appointments?${qs}`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>Date</th><th>Time</th><th>Patient</th><th>Doctor</th><th>Reason</th><th class="num">Fee</th><th>Status</th><th class="num">Actions</th></tr></thead>
    <tbody>${data.items.map((a) => `<tr>
      <td>${esc(fmtDate(a.date))}</td>
      <td class="mono">${esc(a.time)}</td>
      <td><div class="person"><a href="#/patients/${esc(a.patientId)}">${esc(a.patientName)}</a><small>${esc(a.patientMrn)}</small></div></td>
      <td><div class="person">${esc(a.doctorName)}<small>${esc(a.doctorDepartment)}</small></div></td>
      <td>${esc(a.reason || '—')}</td>
      <td class="num">${money(a.fee)}</td>
      <td>${badge(a.status)}${a.invoiceStatus ? `<div class="small muted">Invoice: ${esc(a.invoiceStatus)}</div>` : ''}</td>
      <td class="num"><div class="actions">${apptActions(a)}</div></td></tr>`).join('')}</tbody></table></div>${pager(data, 'appointments')}`
    : empty('No appointments', 'Nothing matches these filters.');
}

function apptActions(a) {
  if (a.status !== 'Scheduled') {
    if (a.status === 'Completed' && !a.invoiceId) {
      return `<button class="btn btn-secondary btn-sm" data-action="new-invoice" data-appt="${esc(a.id)}" data-patient="${esc(a.patientId)}">Invoice</button>`;
    }
    return '';
  }
  return `<button class="btn btn-success btn-sm" data-action="complete-appt" data-id="${esc(a.id)}">Complete</button>
    <button class="btn btn-secondary btn-sm" data-action="edit-appointment" data-id="${esc(a.id)}">Reschedule</button>
    <button class="btn btn-danger btn-sm" data-action="set-status" data-id="${esc(a.id)}" data-status="No-show" data-name="${esc(a.patientName)}">No-show</button>
    <button class="btn btn-danger btn-sm" data-action="set-status" data-id="${esc(a.id)}" data-status="Cancelled" data-name="${esc(a.patientName)}">Cancel</button>`;
}

async function patientOptions(selectedId) {
  const { items } = await api('/patients?limit=100');
  return `<option value="">Select patient…</option>${items.map((p) => `<option value="${esc(p.id)}" ${p.id === selectedId ? 'selected' : ''}>${esc(p.name)} (${esc(p.mrn)})</option>`).join('')}`;
}

async function openAppointmentForm({ id = '', patientId = '' } = {}) {
  const [doctors, patients, existing] = await Promise.all([
    api('/doctors?limit=100'),
    patientOptions(patientId),
    id ? api('/appointments?limit=100').then((r) => r.items.find((x) => x.id === id)) : null,
  ]);
  const a = existing || { patientId, date: todayStr(), time: '', reason: '' };
  const doctorOpts = doctors.items.map((d) => `<option value="${esc(d.id)}" ${d.id === a.doctorId ? 'selected' : ''} ${d.available ? '' : 'disabled'}>
    ${esc(d.name)} · ${esc(d.department)}${d.available ? '' : ' (on leave)'}</option>`).join('');
  openModal({
    title: id ? 'Reschedule appointment' : 'Book appointment',
    submitLabel: id ? 'Save changes' : 'Book appointment',
    form: 'appointment',
    id,
    body: `<div class="form-grid">
      <label class="field full"><span>Patient *</span><select name="patientId" required>${patients}</select></label>
      <label class="field full"><span>Doctor *</span><select name="doctorId" required data-slot-doctor>
        <option value="">Select doctor…</option>${doctorOpts}</select></label>
      <label class="field"><span>Date *</span><input name="date" type="date" required min="${todayStr()}" value="${esc(a.date)}" data-slot-date></label>
      <label class="field"><span>Time *</span><select name="time" required data-slot-time><option value="">Choose a doctor and date first</option></select>
        <span class="hint" data-slot-hint></span></label>
      <label class="field full"><span>Reason for visit</span><input name="reason" value="${esc(a.reason)}" maxlength="300"></label>
    </div>`,
  });
  const backdrop = topModal();
  const doctorSel = backdrop.querySelector('[data-slot-doctor]');
  const dateInp = backdrop.querySelector('[data-slot-date]');
  const timeSel = backdrop.querySelector('[data-slot-time]');
  const hint = backdrop.querySelector('[data-slot-hint]');
  const loadSlots = async () => {
    if (!doctorSel.value || !dateInp.value) return;
    timeSel.innerHTML = '<option value="">Loading…</option>';
    const r = await api(`/availability?doctorId=${encodeURIComponent(doctorSel.value)}&date=${dateInp.value}`);
    const free = r.slots.filter((s) => s.free);
    if (!r.working) hint.textContent = 'The doctor does not work on this day.';
    else if (!free.length) hint.textContent = 'No free slots on this day.';
    else hint.textContent = `${free.length} free slot${free.length === 1 ? '' : 's'}`;
    const keep = a.time;
    timeSel.innerHTML = `<option value="">Select time…</option>${free.map((s) => `<option ${s.time === keep ? 'selected' : ''}>${s.time}</option>`).join('')}`
      + (keep && !free.some((s) => s.time === keep) && a.date === dateInp.value && doctorSel.value === a.doctorId
        ? `<option selected>${esc(keep)}</option>` : '');
  };
  doctorSel.addEventListener('change', loadSlots);
  dateInp.addEventListener('change', loadSlots);
  if (a.doctorId && a.date) loadSlots();
}

async function openCompleteForm(id) {
  const a = (await api('/appointments?limit=100')).items.find((x) => x.id === id);
  openModal({
    title: `Complete visit: ${a.patientName}`,
    submitLabel: 'Mark completed',
    form: 'complete',
    id,
    body: `<p class="muted small" style="margin-top:0">${esc(fmtDate(a.date))} ${esc(a.time)} · ${esc(a.doctorName)}</p>
      <div class="stack">
        <label class="field"><span>Diagnosis</span><input name="diagnosis" maxlength="300"></label>
        <label class="field"><span>Prescription</span><textarea name="prescription" maxlength="2000" placeholder="Medicines, dose, duration"></textarea></label>
        <label class="field"><span>Clinical notes and follow-up</span><textarea name="notes" maxlength="2000"></textarea></label>
      </div>`,
  });
}

/* ---------- billing ---------- */
async function viewBilling() {
  setHeader('Billing & invoices', 'Finance', `<button class="btn btn-secondary" data-action="export" data-collection="invoices">Export CSV</button>
    <button class="btn" data-action="new-invoice">New invoice</button>`);
  const d = await api('/dashboard');
  $('#content').innerHTML = `
    <div class="grid-kpi">
      <div class="card kpi"><div class="label">Outstanding</div><div class="value">${money(d.unpaid.amount)}</div><div class="hint">${d.unpaid.count} unpaid</div></div>
      <div class="card kpi"><div class="label">Collected this month</div><div class="value">${money(d.revenueThisMonth)}</div><div class="hint">Paid invoices</div></div>
    </div>
    <div class="card">
      <div class="toolbar">
        <select data-filter="inv-status" style="max-width:200px" aria-label="Invoice status">
          <option value="">All invoices</option>${['Unpaid', 'Paid', 'Void'].map((x) => `<option ${state.invoices.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
      </div>
      <div id="list"></div></div>`;
  await loadInvoices();
}

async function loadInvoices() {
  const s = state.invoices;
  const qs = new URLSearchParams({ page: s.page, limit: 20 });
  if (s.status) qs.set('status', s.status);
  const data = await api(`/invoices?${qs}`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>Invoice</th><th>Patient</th><th>Issued</th><th class="num">Total</th><th>Status</th><th>Payment</th><th class="num">Actions</th></tr></thead>
    <tbody>${data.items.map((i) => `<tr>
      <td class="mono">${esc(i.number)}</td>
      <td><div class="person"><a href="#/patients/${esc(i.patientId)}">${esc(i.patientName)}</a><small>${esc(i.patientMrn)}</small></div></td>
      <td>${esc(fmtDateTime(i.createdAt))}</td>
      <td class="num">${money(i.total)}${i.discount ? `<div class="small muted">Discount ${money(i.discount)}</div>` : ''}</td>
      <td>${badge(i.status)}</td>
      <td>${esc(i.paymentMethod || '—')}</td>
      <td class="num"><div class="actions">
        <button class="btn btn-secondary btn-sm" data-action="print-invoice" data-id="${esc(i.id)}">Print</button>
        ${i.status === 'Unpaid' ? `<button class="btn btn-success btn-sm" data-action="pay-invoice" data-id="${esc(i.id)}" data-total="${i.total}">Record payment</button>
        <button class="btn btn-danger btn-sm" data-action="void-invoice" data-id="${esc(i.id)}" data-number="${esc(i.number)}">Void</button>` : ''}
      </div></td></tr>`).join('')}</tbody></table></div>${pager(data, 'invoices')}`
    : empty('No invoices', 'Create an invoice for a completed visit or a walk-in patient.');
}

async function openInvoiceForm({ patientId = '', apptId = '' } = {}) {
  const patients = await patientOptions(patientId);
  openModal({
    title: 'New invoice',
    submitLabel: 'Issue invoice',
    form: 'invoice',
    body: `<div class="form-grid">
      <label class="field full"><span>Patient *</span><select name="patientId" required data-inv-patient>${patients}</select></label>
      <label class="field full"><span>Link to completed visit (optional)</span><select name="appointmentId" data-inv-appt>
        <option value="">None: walk-in or other charges</option></select></label>
      <div class="field full"><span>Line items *</span>
        <div data-items class="stack" style="margin-top:0"></div>
        <button type="button" class="btn btn-secondary btn-sm" style="width:fit-content" data-add-item>+ Add line</button>
      </div>
      <label class="field"><span>Discount (৳)</span><input name="discount" type="number" min="0" step="10" value="0" data-discount></label>
      <div class="field"><span>Total</span><div class="card" style="padding:9px 12px;font-weight:700" data-total>${money(0)}</div></div>
    </div>`,
  });
  const modal = topModal();
  const itemsBox = modal.querySelector('[data-items]');
  const addItem = (desc = '', amount = '') => {
    const row = document.createElement('div');
    row.className = 'row';
    row.style.flexWrap = 'nowrap';
    row.innerHTML = `<input name="itemDesc" placeholder="Description" value="${esc(desc)}" maxlength="200" style="flex:2" required>
      <input name="itemAmt" type="number" min="0" step="10" placeholder="Amount" value="${esc(amount)}" style="flex:1" required>
      <button type="button" class="btn btn-danger btn-sm" data-remove-item aria-label="Remove line">×</button>`;
    itemsBox.appendChild(row);
    recalc();
  };
  const recalc = () => {
    const total = [...itemsBox.querySelectorAll('[name="itemAmt"]')].reduce((s, el) => s + (Number(el.value) || 0), 0);
    const disc = Number(modal.querySelector('[data-discount]').value) || 0;
    modal.querySelector('[data-total]').textContent = money(Math.max(total - disc, 0));
  };
  modal.addEventListener('input', recalc);
  modal.addEventListener('click', (e) => {
    if (e.target.matches('[data-add-item]')) addItem();
    if (e.target.matches('[data-remove-item]')) { e.target.closest('.row').remove(); recalc(); }
  });
  modal.querySelector('[data-inv-patient]').addEventListener('change', async (e) => {
    const sel = modal.querySelector('[data-inv-appt]');
    sel.innerHTML = '<option value="">None: walk-in or other charges</option>';
    if (!e.target.value) return;
    const { items } = await api(`/appointments?patientId=${e.target.value}&status=Completed&limit=50`);
    for (const a of items.filter((x) => !x.invoiceId)) {
      sel.insertAdjacentHTML('beforeend', `<option value="${esc(a.id)}" data-fee="${a.fee}" data-desc="Consultation - ${esc(a.doctorName)}">${esc(fmtDate(a.date))} · ${esc(a.doctorName)}</option>`);
    }
  });
  modal.querySelector('[data-inv-appt]').addEventListener('change', (e) => {
    const opt = e.target.selectedOptions[0];
    itemsBox.innerHTML = '';
    if (opt?.dataset.fee) addItem(opt.dataset.desc, opt.dataset.fee);
    else addItem();
  });
  addItem();
  if (patientId) modal.querySelector('[data-inv-patient]').dispatchEvent(new Event('change'));
  if (apptId) {
    setTimeout(() => {
      const sel = modal.querySelector('[data-inv-appt]');
      sel.value = apptId;
      sel.dispatchEvent(new Event('change'));
    }, 250);
  }
}

async function printInvoice(id) {
  const inv = await api(`/invoices/${encodeURIComponent(id)}`);
  const w = window.open('', '_blank', 'width=820,height=900');
  if (!w) return toast('Allow pop-ups to print invoices', 'err');
  w.document.write(`<!DOCTYPE html><html><head><title>${esc(inv.number)}</title>
    <style>body{font-family:system-ui,sans-serif;color:#0f172a;padding:40px;max-width:720px;margin:auto}
    h1{color:#0e7490;margin:0}table{width:100%;border-collapse:collapse;margin-top:24px}
    th,td{padding:10px;border-bottom:1px solid #e2e8f0;text-align:left}th:last-child,td:last-child{text-align:right}
    .meta{color:#64748b;font-size:14px}.total{font-size:20px;font-weight:700;text-align:right;margin-top:16px}
    .status{display:inline-block;padding:4px 12px;border-radius:99px;background:${inv.status === 'Paid' ? '#d1fae5' : '#dbeafe'};font-weight:600}</style>
    </head><body>
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <div><h1>MediCare HMS</h1><div class="meta">Hospital Management System</div></div>
      <div style="text-align:right"><strong>${esc(inv.number)}</strong><div class="meta">${esc(fmtDateTime(inv.createdAt))}</div>
      <span class="status">${esc(inv.status)}</span></div>
    </div>
    <p><strong>Billed to:</strong> ${esc(inv.patientName)} (${esc(inv.patientMrn)})</p>
    <table><thead><tr><th>Description</th><th>Amount</th></tr></thead><tbody>
      ${inv.items.map((i) => `<tr><td>${esc(i.description)}</td><td>${money(i.amount)}</td></tr>`).join('')}
    </tbody></table>
    <p class="total">Subtotal ${money(inv.subtotal)}${inv.discount ? `<br>Discount −${money(inv.discount)}` : ''}<br>Total ${money(inv.total)}</p>
    ${inv.status === 'Paid' ? `<p class="meta">Paid by ${esc(inv.paymentMethod)} on ${esc(inv.paidOn)}</p>` : ''}
    <p class="meta" style="margin-top:48px">Thank you for choosing MediCare HMS. This is a computer-generated invoice.</p>
    </body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

/* ---------- AI search ---------- */
const SAMPLE_QUESTIONS = [
  'Which doctors work in cardiology?',
  'Show appointments that are still scheduled',
  'Which patients have asthma?',
  'What invoices are unpaid?',
];

async function viewAI() {
  setHeader('AI search', 'Tools', '');
  const h = await fetch('/api/health').then((r) => r.json()).catch(() => ({}));
  $('#content').innerHTML = `
    <div class="card">
      <div class="card-head"><h2>Ask about your records</h2>
        <span class="badge ${h.aiEnabled ? 'completed' : 'cancelled'}">${h.aiEnabled ? 'AI answers on' : 'Keyword mode'}</span></div>
      <form class="ai-box" data-form="ai">
        <input name="question" required maxlength="1000" placeholder="e.g. Which patients have an appointment this week?" aria-label="Question">
        <button class="btn" type="submit">Ask</button>
      </form>
      <div class="chips">${SAMPLE_QUESTIONS.map((q) => `<button type="button" class="chip" data-action="ask-sample" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    </div>
    <div class="card" id="ai-out" hidden></div>`;
}

/* ---------- audit ---------- */
async function viewAudit() {
  setHeader('Audit log', 'Tools', '');
  $('#content').innerHTML = `<div class="card"><p class="muted small" style="margin-top:0">Every create, change, payment and deletion is recorded with the user and time.</p><div id="list"></div></div>`;
  const s = state.audit;
  const data = await api(`/audit?page=${s.page}&limit=25`);
  $('#list').innerHTML = data.total ? `<div class="table-wrap"><table>
    <thead><tr><th>When</th><th>User</th><th>Action</th><th>Area</th><th>Details</th></tr></thead>
    <tbody>${data.items.map((e) => `<tr>
      <td>${esc(fmtDateTime(e.at))}</td><td>${esc(e.user)}</td>
      <td><span class="badge">${esc(e.action)}</span></td><td>${esc(e.collection)}</td><td>${esc(e.summary)}</td></tr>`).join('')}</tbody></table></div>${pager(data, 'audit')}`
    : empty('No activity yet', 'Changes will appear here as staff use the system.');
}

/* ==========================================================================
   Actions (delegated)
   ========================================================================== */

const actions = {
  logout() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem('hms_user');
    location.hash = '';
    render();
  },
  go(el) { location.hash = el.dataset.to; },
  'close-modal'(el) { closeModal(el); },
  page(el) {
    state[el.dataset.key].page = Number(el.dataset.page);
    if (el.dataset.key === 'patients') loadPatients();
    else if (el.dataset.key === 'doctors') loadDoctors();
    else if (el.dataset.key === 'appointments') loadAppointments();
    else if (el.dataset.key === 'invoices') loadInvoices();
    else render();
  },
  'appt-today'() {
    state.appointments.date = todayStr();
    state.appointments.page = 1;
    render();
  },
  async export(el) {
    const res = await api(`/export/${el.dataset.collection}`, { raw: true });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: `${el.dataset.collection}.csv` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('CSV export downloaded', 'ok');
  },
  'new-patient'() { return openPatientForm(); },
  'edit-patient'(el) { return openPatientForm(el.dataset.id); },
  async 'delete-patient'(el) {
    const ok = await confirmBox(`Delete ${el.dataset.name}? Patients with appointments or invoices cannot be deleted.`,
      { label: 'Delete', danger: true });
    if (!ok) return;
    await api(`/patients/${el.dataset.id}`, { method: 'DELETE' });
    toast('Patient deleted', 'ok');
    render();
  },
  'new-doctor'() { return openDoctorForm(); },
  'edit-doctor'(el) { return openDoctorForm(el.dataset.id); },
  async 'delete-doctor'(el) {
    const ok = await confirmBox(`Remove ${el.dataset.name} from the directory? Doctors with appointment history cannot be removed; mark them unavailable instead.`,
      { label: 'Remove', danger: true });
    if (!ok) return;
    await api(`/doctors/${el.dataset.id}`, { method: 'DELETE' });
    toast('Doctor removed', 'ok');
    render();
  },
  'new-appointment'(el) { return openAppointmentForm({ patientId: el.dataset.patient || '' }); },
  'edit-appointment'(el) { return openAppointmentForm({ id: el.dataset.id }); },
  'complete-appt'(el) { return openCompleteForm(el.dataset.id); },
  async 'set-status'(el) {
    const verb = el.dataset.status === 'Cancelled' ? 'Cancel' : 'Mark as no-show';
    const ok = await confirmBox(`${verb} the appointment for ${el.dataset.name}?`,
      { title: `${verb}?`, label: verb, danger: true });
    if (!ok) return;
    await api(`/appointments/${el.dataset.id}/status`, { method: 'PATCH', body: { status: el.dataset.status } });
    toast(`Appointment updated: ${el.dataset.status}`, 'ok');
    render();
  },
  'new-invoice'(el) {
    if (el.dataset.appt) return openInvoiceForm({ patientId: el.dataset.patient, apptId: el.dataset.appt });
    return openInvoiceForm({ patientId: el.dataset.patient || '' });
  },
  'pay-invoice'(el) {
    const backdrop = openModal({
      title: 'Record payment',
      sm: true,
      submitLabel: `Confirm ${money(el.dataset.total)}`,
      form: 'pay',
      id: el.dataset.id,
      body: `<label class="field"><span>Payment method *</span>
        <select name="paymentMethod" required>${PAYMENT_METHODS.map((m) => `<option>${m}</option>`).join('')}</select></label>`,
    });
    return backdrop;
  },
  async 'void-invoice'(el) {
    const ok = await confirmBox(`Void invoice ${el.dataset.number}? This cannot be undone.`, { label: 'Void', danger: true });
    if (!ok) return;
    await api(`/invoices/${el.dataset.id}/void`, { method: 'PATCH' });
    toast('Invoice voided', 'ok');
    render();
  },
  'print-invoice'(el) { return printInvoice(el.dataset.id); },
  'ask-sample'(el) {
    const form = document.querySelector('[data-form="ai"]');
    form.querySelector('input').value = el.dataset.q;
    form.requestSubmit();
  },
};

/* Filters and search: update state and reload only the list, so typing keeps focus. */
const filters = {
  'patients-q': debounce((v) => { state.patients.q = v; state.patients.page = 1; loadPatients(); }, 250),
  'doctors-q': debounce((v) => { state.doctors.q = v; state.doctors.page = 1; loadDoctors(); }, 250),
  'doctors-dept': (v) => { state.doctors.department = v; state.doctors.page = 1; loadDoctors(); },
  'appt-date': (v) => { state.appointments.date = v; state.appointments.page = 1; loadAppointments(); },
  'appt-status': (v) => { state.appointments.status = v; state.appointments.page = 1; loadAppointments(); },
  'appt-doctor': (v) => { state.appointments.doctorId = v; state.appointments.page = 1; loadAppointments(); },
  'inv-status': (v) => { state.invoices.status = v; state.invoices.page = 1; loadInvoices(); },
};

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* Form submissions */
const forms = {
  async login(form) {
    const { username, password } = readForm(form);
    const r = await api('/auth/login', { method: 'POST', body: { username, password } });
    sessionStorage.setItem(TOKEN_KEY, r.token);
    sessionStorage.setItem('hms_user', r.user);
    toast(`Welcome back, ${r.user}`, 'ok');
    location.hash = '#/dashboard';
    render();
  },
  async ai(form) {
    const question = readForm(form).question.trim();
    const out = $('#ai-out');
    out.hidden = false;
    out.innerHTML = '<div class="muted">Searching records…</div>';
    const r = await api('/ai/ask', { method: 'POST', body: { question } });
    out.innerHTML = `
      <div class="card-head"><h2>Answer</h2><span class="badge">${r.aiEnabled ? 'AI' : 'Keyword'}</span></div>
      ${r.warning ? `<div class="alert warn">${esc(r.warning)}</div>` : ''}
      <div class="answer">${esc(r.answer)}</div>
      ${r.sources.length ? `<h3 style="margin:20px 0 8px;font-size:14px">Matching records</h3>
        <ul class="sources" style="padding-left:18px;margin:0">${r.sources.map((s) => `<li>${esc(s.label)}</li>`).join('')}</ul>` : ''}`;
  },
  async patient(form) {
    const data = readForm(form);
    const id = form.dataset.id;
    if (id) await api(`/patients/${id}`, { method: 'PUT', body: data });
    else await api('/patients', { method: 'POST', body: data });
    closeModal(form);
    toast(id ? 'Patient record updated' : 'Patient registered', 'ok');
    render();
  },
  async doctor(form) {
    const data = readForm(form);
    const id = form.dataset.id;
    if (id) await api(`/doctors/${id}`, { method: 'PUT', body: data });
    else await api('/doctors', { method: 'POST', body: data });
    closeModal(form);
    toast(id ? 'Doctor updated' : 'Doctor added', 'ok');
    render();
  },
  async appointment(form) {
    const data = readForm(form);
    const id = form.dataset.id;
    if (id) await api(`/appointments/${id}`, { method: 'PUT', body: data });
    else await api('/appointments', { method: 'POST', body: data });
    closeModal(form);
    toast(id ? 'Appointment rescheduled' : 'Appointment booked', 'ok');
    render();
  },
  async complete(form) {
    const data = readForm(form);
    await api(`/appointments/${form.dataset.id}/status`, {
      method: 'PATCH',
      body: { status: 'Completed', diagnosis: data.diagnosis, prescription: data.prescription, notes: data.notes },
    });
    closeModal(form);
    toast('Visit completed and recorded', 'ok');
    render();
  },
  async invoice(form) {
    const data = readForm(form);
    const descs = [...form.querySelectorAll('[name="itemDesc"]')];
    const amounts = [...form.querySelectorAll('[name="itemAmt"]')];
    const items = descs.map((el, i) => ({ description: el.value.trim(), amount: Number(amounts[i].value) }));
    const body = {
      patientId: data.patientId,
      appointmentId: data.appointmentId || undefined,
      discount: Number(data.discount) || 0,
      items,
    };
    await api('/invoices', { method: 'POST', body });
    closeModal(form);
    toast('Invoice issued', 'ok');
    render();
  },
  async pay(form) {
    const { paymentMethod } = readForm(form);
    await api(`/invoices/${form.dataset.id}/pay`, { method: 'PATCH', body: { paymentMethod } });
    closeModal(form);
    toast('Payment recorded', 'ok');
    render();
  },
};

/* ---------- global event wiring ---------- */
document.addEventListener('click', async (e) => {
  if (e.target.matches('[data-backdrop]')) return closeModal(e.target);
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  try {
    await fn(el);
  } catch (err) {
    if (err.message !== 'Session expired') toast(err.message, 'err');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const open = document.querySelectorAll('.modal-backdrop');
    if (open.length) open[open.length - 1].remove();
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  const name = form.dataset?.form;
  if (!name || !forms[name]) return;
  e.preventDefault();
  const errEl = form.querySelector('.form-error');
  const submit = form.querySelector('button[type="submit"]');
  if (errEl) errEl.textContent = '';
  if (submit) submit.disabled = true;
  try {
    await forms[name](form);
  } catch (err) {
    if (err.message === 'Session expired') return;
    if (errEl) errEl.textContent = err.message;
    else toast(err.message, 'err');
  } finally {
    if (submit) submit.disabled = false;
  }
});

document.addEventListener('input', (e) => {
  const key = e.target.dataset?.filter;
  if (key === 'patients-q' || key === 'doctors-q') filters[key](e.target.value);
});

document.addEventListener('change', (e) => {
  const key = e.target.dataset?.filter;
  if (key && key !== 'patients-q' && key !== 'doctors-q' && filters[key]) filters[key](e.target.value);
});

window.addEventListener('hashchange', () => {
  if (sessionStorage.getItem(TOKEN_KEY)) render();
});

render();
