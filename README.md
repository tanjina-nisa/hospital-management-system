# MediCare HMS: Hospital Management System with AI Search

A small hospital management web app built with Node.js, Express and vanilla JavaScript.

## Live demo

- Render: https://hospital-management-system-nu64.onrender.com
- Vercel: https://hospital-management-system-lac-one.vercel.app

The free hosts sleep when idle, so the first load can take up to about a minute.

## Admin login

All patient, doctor, appointment and AI endpoints require an admin login. Sign in with the username `admin` and the password set by the server owner.

To set up an admin on your own deployment, set these environment variables:

| Variable | Required | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | Yes | The admin password. Without it, login is disabled. |
| `ADMIN_USERNAME` | No | Defaults to `admin`. |
| `ADMIN_SECRET` | Recommended | Signs login tokens. Use a long random string. |

Never commit real passwords. Set them in the Render or Vercel dashboard.

## Features

- **Dashboard**: patient, doctor and appointment counts, plus upcoming appointments
- **Patients**: add, view and delete patient records (age, gender, phone, blood group, diagnosis)
- **Doctors**: add, view and delete doctors with specialty and availability
- **Appointments**: book appointments, change status (Scheduled / Completed / Cancelled), delete
- **AI Search**: ask questions in plain English about the hospital's records. With an `ANTHROPIC_API_KEY`, Claude answers from the records. Without a key, it falls back to keyword search.

## Run locally

```bash
npm install
npm start
# open http://localhost:3000
```

To turn on AI answers:

```bash
export ANTHROPIC_API_KEY=your-key   # Windows PowerShell: $env:ANTHROPIC_API_KEY="your-key"
npm start
```

## Project structure

```
server.js          Express server, REST API, AI search endpoint
public/index.html  App shell and navigation
public/app.js      Client-side views, forms and AI search UI
public/style.css   Styling
vercel.json        Vercel configuration
render.yaml        Render Blueprint
```

## REST API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Status and whether AI is enabled |
| GET | `/api/stats` | Counts and upcoming appointments |
| GET / POST | `/api/patients` | List / add patients |
| PUT / DELETE | `/api/patients/:id` | Update / delete a patient |
| GET / POST | `/api/doctors` | List / add doctors |
| PUT / DELETE | `/api/doctors/:id` | Update / delete a doctor |
| GET / POST | `/api/appointments` | List / book appointments |
| PUT / DELETE | `/api/appointments/:id` | Update status / delete |
| POST | `/api/ai/ask` | Body `{ "question": "..." }`, returns an answer and matched records |

## Deploy

### GitHub

```bash
git init
git add .
git commit -m "Initial commit: MediCare HMS"
git branch -M main
git remote add origin https://github.com/tanjina-nisa/hospital-management-system.git
git push -u origin main
```

### Render (free web service, recommended for the full app)

1. Go to render.com, sign in with GitHub, and choose **New > Blueprint**.
2. Select the `hospital-management-system` repo. Render reads `render.yaml`.
3. Set `ANTHROPIC_API_KEY` in the Environment tab (optional).
4. Deploy. Your app will be at `https://medicare-hms.onrender.com` (the exact name may vary).

### Vercel (free)

1. Go to vercel.com, click **Add New > Project**, and import the GitHub repo.
2. Leave the defaults. `vercel.json` routes all requests to `server.js`.
3. Add `ANTHROPIC_API_KEY` under Settings > Environment Variables (optional).
4. Deploy.

## Important notes

- **Data storage**: records are saved in a JSON file (`data/db.json`). Free hosts use temporary disks, so data can reset on redeploy or after the service sleeps. For real use, replace the JSON store with a hosted database such as Neon (Postgres) or MongoDB Atlas.
- **Sample data**: the app starts with three sample doctors, two patients and one appointment. Delete or edit them as needed.
- **Privacy**: when AI is on, the records are sent to Anthropic's API to answer questions. Use fake or anonymised data for demos. Do not enter real patient data unless the storage and privacy requirements are met.
- **Not medical advice**: the AI assistant is limited to administrative information.
