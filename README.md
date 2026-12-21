# MediCare HMS: Hospital Management System

A full-stack hospital management system for clinics and small hospitals. Staff manage patients, doctors, appointments and billing from one secure portal, and can ask questions about their records in plain language.

**Live demo:** [Render](https://hospital-management-system-nu64.onrender.com) · [Vercel](https://hospital-management-system-lac-one.vercel.app)
*(Free hosting: the first load can take up to a minute after inactivity. Demo data resets on restart.)*

## Features

| Area | What it does |
| --- | --- |
| **Patients** | Registration with an auto-generated MRN, duplicate detection, age from date of birth, allergies, emergency contact, full medical summary, search and pagination. |
| **Doctors** | Department, qualification, consultation fee, working days and hours, leave status. Cards with workload. |
| **Appointments** | Booking uses live slot availability. It blocks double-booking for both doctor and patient, enforces working days and hours, and supports reschedule, cancel and no-show. Completing a visit records diagnosis, prescription and follow-up notes. |
| **Billing** | Invoices from completed visits or walk-in charges, discounts, payment recording by method (cash, card, mobile banking, insurance), void, printable invoice, outstanding balance and monthly revenue. |
| **Dashboard** | Totals, today's schedule, upcoming appointments, status breakdown, doctor workload for the next 7 days, recent activity. |
| **AI search** | Ask questions such as "Which doctors work in cardiology?". Uses Claude when an API key is set, otherwise keyword search. |
| **Audit log** | Every create, change, payment, void and deletion is recorded with the user and time. |
| **Exports** | CSV export of patients, doctors, appointments and invoices, opened cleanly in Excel (UTF-8 with BOM, formula-injection safe). |
| **Security** | Token-based staff login, login rate limiting, HMAC-signed session tokens with expiry, security headers (CSP, frame denial, nosniff), input validation on every endpoint. |

## Tech stack

- **Backend:** Node.js 22, Express 4. Business rules live in `server.js`: validation, scheduling, billing state machine and audit.
- **Frontend:** Vanilla JavaScript single-page app with hash routing, no build step, escaped rendering. Responsive layout.
- **Storage:** JSON file with atomic writes. Suitable for demos and single-clinic pilots. See *Production notes* below.
- **Tests:** Node's built-in test runner (`node:test`), 16 API tests covering business rules, auth, billing, audit and export.

## Run locally

```bash
npm install
cp .env.example .env          # then set ADMIN_PASSWORD
export $(grep -v '^#' .env | xargs) && npm start
# open http://localhost:3000 (homepage) or http://localhost:3000/app.html (staff portal)
```

Run the tests:

```bash
npm test
```

## Project structure

```
server.js            API, validation, scheduling, billing, audit, AI search
public/index.html    Public homepage
public/app.html      Staff portal shell
public/app.js        Staff portal application
public/style.css     Design system and layout
public/home.js       Homepage status check
tests/api.test.js    API test suite (isolated temporary data)
render.yaml          Render Blueprint
vercel.json          Vercel configuration
```

## API overview

All routes except `/api/health` and `/api/auth/login` require `Authorization: Bearer <token>`.

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/auth/login` | Staff login, returns a token |
| GET | `/api/dashboard` | KPIs, schedule, workload, activity |
| GET / POST | `/api/patients` | List (with `q`, `page`, `limit`) or register |
| GET / PUT / DELETE | `/api/patients/:id` | Record with appointments and invoices, update, delete |
| GET / POST | `/api/doctors` | List (with `q`, `department`) or add |
| PUT / DELETE | `/api/doctors/:id` | Update or remove |
| GET | `/api/availability?doctorId&date` | Free and taken slots for a doctor on a day |
| GET / POST | `/api/appointments` | List (filter by `date`, `status`, `doctorId`, `patientId`) or book |
| PUT / DELETE | `/api/appointments/:id` | Reschedule or delete a scheduled appointment |
| PATCH | `/api/appointments/:id/status` | Complete (with clinical notes), cancel or mark no-show |
| GET / POST | `/api/invoices` | List or issue an invoice |
| PATCH | `/api/invoices/:id/pay` | Record payment |
| PATCH | `/api/invoices/:id/void` | Void an unpaid invoice |
| GET | `/api/audit` | Audit trail |
| GET | `/api/export/:collection` | CSV download |
| POST | `/api/ai/ask` | Natural-language search over records |

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Yes | Staff password. Login is disabled if empty. |
| `ADMIN_USERNAME` | No | Defaults to `admin`. |
| `ADMIN_SECRET` | Recommended | Signs session tokens. |
| `HOSPITAL_TZ` | No | Defaults to `Asia/Dhaka`. Used for "today", ages and slot times. |
| `ANTHROPIC_API_KEY` | No | Enables AI answers. |
| `AI_MODEL` | No | Defaults to `claude-haiku-5-5`. |

## Deploy

- **Render:** connect the repository. `render.yaml` is a Blueprint, so Render reads it automatically. Set `ADMIN_PASSWORD` and optionally `ANTHROPIC_API_KEY` in the dashboard.
- **Vercel:** import the repository. `vercel.json` routes all requests to the Express server. Set the same environment variables under Settings → Environment Variables.

## Production notes

This project is a strong foundation, but it is not yet ready to run a live hospital. Before selling it or using it with real patient data, the following are needed:

1. **Database:** replace the JSON file with PostgreSQL (or similar) for concurrency, backups and point-in-time recovery. Free hosts also reset local files on restart.
2. **Multi-user access:** individual staff accounts with roles (admin, receptionist, doctor, billing), password hashing (bcrypt or argon2) and MFA.
3. **Compliance:** patient data handling policies, encryption at rest and in transit, and local regulation review. Hospitals usually require a formal security assessment before adoption.
4. **Operations:** automated backups, error monitoring, structured logs, CI on each push.
5. **Integrations:** SMS or email reminders for appointments, payment gateways (bKash, Nagad, card), and lab or pharmacy modules.

## Author

Built by Tanjina Akter Nisa.

## License

All rights reserved unless a license is added later.
