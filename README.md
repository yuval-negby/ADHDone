# ADHDone

**An ADHD-friendly day planner.** Dump your tasks in, say how you feel today, and Claude turns them into a realistic, time-blocked schedule around your fixed commitments, with a reminder before each block.

[![CI](https://github.com/yuval-negby/ADHDone/actions/workflows/ci.yml/badge.svg)](https://github.com/yuval-negby/ADHDone/actions/workflows/ci.yml)

**Live app:** https://adhdone-lyart.vercel.app. Press **Try the demo** on the login page; no sign-up needed.

<p>
  <img src="docs/screenshots/tasks.png" width="19%" alt="Task list with suggestions of what to do next">
  <img src="docs/screenshots/plan.png" width="19%" alt="Planning a day: mood, hours and requests">
  <img src="docs/screenshots/schedule.png" width="19%" alt="A time-blocked schedule built by Claude">
  <img src="docs/screenshots/calendar.png" width="19%" alt="Month calendar in dark mode">
  <img src="docs/screenshots/notes.png" width="19%" alt="Notes with a checklist, in dark mode">
</p>

## Why

Planning a day is hard with ADHD: estimating how long things take, deciding what goes first, and switching from one task to the next. ADHDone takes over the planning and leaves you the doing. You pick what you want to get done, tell it how you're feeling, and get a schedule that fits around your meetings and sleep. Then the app nudges you when it's time to move on.

## Features

- **AI schedule builder:** Claude turns the tasks you pick into time blocks around your fixed tasks. It takes your mood, the hours of your day and requests like *"no two hard tasks back to back"* into account, and adds a short tip to each block.
- **Adjust in plain language:** *"Move the gym to the evening"* or *"Give me a longer lunch"* reworks a saved schedule. You can also edit, add, delete or tick off blocks by hand.
- **Tasks:**
  - Due dates, priorities and recurrence (daily, weekly, custom weekdays).
  - Subtasks, which AI can generate for you.
  - A "what to do next" shortlist.
- **Fixed tasks:** meetings, sleep and other commitments with set times.
  - Overnight ones (sleep 23:00–07:00) are split across the two days they touch.
  - You can skip a single occurrence.
- **Reminders:** a push notification a few minutes before each block (at the start, or 5, 10 or 15 minutes before), sent even when the app is closed. Breaks and finished blocks are skipped, and any block can be muted.
- **Notes:** pinned notes, search and checklists. A note can be turned into a task with one tap. Hebrew and English text can be mixed.
- **Calendar:** a month view of fixed tasks and saved schedules.
- **Installable PWA:**
  - Runs as an app on Android.
  - Offline, it shows your last saved data.
  - Light and dark mode follow the system setting.

## Tech stack

| | |
|---|---|
| **Frontend** | React 19, Vite, plain CSS with design tokens, PWA (vite-plugin-pwa / Workbox) |
| **Backend** | Node.js, Express 5, deployed as a Vercel serverless function |
| **Database** | PostgreSQL on Supabase |
| **Auth** | Supabase Auth (JWT, verified on the server against Supabase's JWKS) |
| **AI** | Claude via the Anthropic SDK, with structured outputs (JSON Schema) |
| **Notifications** | Web Push (VAPID), driven by a `pg_cron` job in Postgres |
| **Testing / CI** | `node:test` API tests against a real Postgres, GitHub Actions |

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser / installed PWA"]
    UI["React app"]
    SW["Service worker<br/>offline cache + push"]
  end
  subgraph Vercel
    API["Express API<br/>(serverless function)"]
  end
  subgraph Supabase
    Auth["Supabase Auth"]
    DB[("Postgres<br/>RLS on every table")]
    Cron["pg_cron<br/>every minute"]
  end
  Claude["Claude API"]
  Push["Browser push service"]

  UI -- "sign in" --> Auth
  UI -- "REST + JWT" --> API
  API -- "verify JWT (JWKS)" --> Auth
  API --> DB
  API -- "build / adjust schedules" --> Claude
  Cron -- "POST /api/push/tick" --> API
  API -- "Web Push" --> Push --> SW
```

The browser never talks to the database directly. Every table has row level security enabled with no policies, so Supabase's public REST API can't reach the data. All access goes through the API, which checks the user's token and scopes every query by user id.

## Engineering highlights

- **Reliable AI output.** Responses are constrained to a JSON Schema (structured outputs), so the server never has to repair malformed JSON. The adjust prompt derives the day's boundaries from the schedule itself, so a change can't push blocks past the end of the day.
- **Reminders on a serverless backend.** Vercel only runs code on request, so a `pg_cron` job inside Postgres calls a protected endpoint every minute. Each tick:
  - Works out which blocks are due in each user's own time zone.
  - Claims each reminder in the database before sending it, so overlapping ticks never send one twice.
  - Sends with high urgency, so Android doesn't hold the notification until the phone wakes up.
- **A demo that can't be abused.**
  - Demo visitors get a short-lived HS256 token from the API. It's signed with its own key and verified separately from Supabase's ES256 tokens, so neither kind can pass as the other.
  - The demo data resets daily.
  - Its AI usage has a daily cap.
  - One environment variable turns the whole demo off.
- **Manual approval of new accounts.** New sign-ups can't use the API until they're approved, which keeps the AI bill under control.
- **Offline reads, safe writes.** The service worker answers GET requests from the last saved copy when offline. Writes are blocked in the app with a clear message rather than failing silently.

## Testing and CI

The API tests (`server/test/`) run against a real, disposable Postgres database built from [`server/schema.sql`](server/schema.sql). They cover:
- Notes, tasks and overnight splitting.
- Reminder timing across time zones.
- The demo's token checks and daily limits.
- Authentication and CORS.
- That one user can never read or change another user's data.

On every push, [GitHub Actions](.github/workflows/ci.yml):
- Runs the tests with a Postgres service container.
- Checks that the API loads in an environment without `require(esm)` support (an ESM-only dependency once took the deployed API down).
- Lints and builds the client.

## Running locally

Requirements: Node.js 20+ and PostgreSQL. A Supabase project is needed for sign-in.

```bash
# Database: create one and load the schema
createdb adhdone
psql adhdone -f server/schema.sql

# API on http://localhost:3001
cd server
npm install
npm run dev

# App on http://localhost:5173
cd client
npm install
npm run dev
```

**`server/.env`**

| Variable | Purpose |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Local Postgres |
| `SUPABASE_DB_HOST`, `SUPABASE_DB_PORT`, `SUPABASE_DB_USER`, `SUPABASE_DB_PASSWORD` | Supabase Postgres (used instead of the local one when set) |
| `SUPABASE_URL` | For verifying sign-in tokens |
| `ANTHROPIC_API_KEY` | Claude |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Push notifications (`npx web-push generate-vapid-keys`) |
| `CRON_SECRET` | Shared secret for the reminder cron job ([`server/setup-cron.js`](server/setup-cron.js)) |
| `DEMO_ENABLED`, `DEMO_JWT_SECRET`, `DEMO_AI_DAILY_LIMIT` | Optional public demo account |
| `CORS_ORIGINS` | Optional extra allowed origins |

**`client/.env`**

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | API base URL (defaults to `http://localhost:3001/api`) |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Supabase project URL and publishable key |

To run the tests, from `server/`, run `npm test`. They create and use a separate `adhdone_test` database.

## Project structure

```
client/                React app (PWA)
  src/components/        Screens and UI pieces
  src/lib/               Supabase client, push subscription helpers
  public/push-sw.js      Push and notification-click handlers
server/                Express API
  index.js               App setup, CORS, AI schedule builder
  routes/                tasks, schedules, notes, push
  middleware/auth.js     JWT verification, approval gate, demo tokens
  ai.js                  Claude calls with structured outputs
  push.js                Reminder timing and sending
  demo.js                Demo account: tokens, daily reset, AI limit
  schema.sql             Full database schema
  test/                  API tests
.github/workflows/     CI
```
