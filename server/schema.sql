-- The full current database schema, in one place.
--
-- The migrateN.js files are the history of how the production database got
-- here; this file is the end result. Use it to set up a fresh database (the
-- tests and CI build theirs from it). It is safe to run more than once.
--
-- Every table has row level security enabled with no policies: Supabase's
-- public REST API (which uses the key shipped in the frontend) can't read or
-- write any of them. The Express server connects as the table owner, which
-- bypasses RLS, and scopes every query by user_id itself.

CREATE TABLE IF NOT EXISTS tasks (
  id                  SERIAL PRIMARY KEY,
  title               TEXT NOT NULL,
  notes               TEXT,
  status              TEXT NOT NULL DEFAULT 'pending',
  due_date            DATE,
  recurrence          TEXT NOT NULL DEFAULT 'none',
  recurrence_days     INTEGER,
  last_completed      DATE,
  snooze_until        DATE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  task_type           TEXT NOT NULL DEFAULT 'flexible',
  start_time          TIME,
  end_time            TIME,
  recurrence_weekdays TEXT,
  skipped_dates       TEXT NOT NULL DEFAULT '[]',
  parent_id           INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
  user_id             TEXT,
  priority            TEXT
);

CREATE TABLE IF NOT EXISTS schedules (
  id         SERIAL PRIMARY KEY,
  date       DATE NOT NULL DEFAULT CURRENT_DATE,
  mood       TEXT,
  blocks     JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id    TEXT
);

-- Manual approval of new users (see middleware/auth.js)
CREATE TABLE IF NOT EXISTS user_approvals (
  user_id    TEXT PRIMARY KEY,
  email      TEXT,
  approved   BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notes (
  id         SERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL,
  title      TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL DEFAULT '',
  pinned     BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notes_user_id_idx ON notes (user_id);

-- Push reminders (see push.js)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         SERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx ON push_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id             TEXT PRIMARY KEY,
  notify_lead_minutes INTEGER NOT NULL DEFAULT 5,
  timezone            TEXT NOT NULL DEFAULT 'UTC'
);

CREATE TABLE IF NOT EXISTS push_sent (
  schedule_id INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  block_key   TEXT NOT NULL,
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (schedule_id, block_key)
);

-- Public demo account (see demo.js); a single row
CREATE TABLE IF NOT EXISTS demo_state (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  last_reset DATE,
  ai_day     DATE,
  ai_calls   INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE tasks              ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedules          ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_approvals     ENABLE ROW LEVEL SECURITY;
ALTER TABLE notes              ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_sent          ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_state         ENABLE ROW LEVEL SECURITY;
