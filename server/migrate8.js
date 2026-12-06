require("dotenv").config();
const pool = require("./db");

// Push notifications for schedule blocks.
// All three tables have RLS enabled with no policies (server-only access).
//
// push_subscriptions: one row per device that turned reminders on.
// user_settings:      how many minutes before a block to remind, and the
//                     user's time zone (schedule times are local wall-clock).
// push_sent:          which block reminders went out, so each is sent once.
async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id         SERIAL PRIMARY KEY,
      user_id    TEXT NOT NULL,
      endpoint   TEXT NOT NULL UNIQUE,
      p256dh     TEXT NOT NULL,
      auth       TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx ON push_subscriptions (user_id);
    ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id             TEXT PRIMARY KEY,
      notify_lead_minutes INTEGER NOT NULL DEFAULT 5,
      timezone            TEXT NOT NULL DEFAULT 'UTC'
    );
    ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;

    CREATE TABLE IF NOT EXISTS push_sent (
      schedule_id INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
      block_key   TEXT NOT NULL,
      sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (schedule_id, block_key)
    );
    ALTER TABLE push_sent ENABLE ROW LEVEL SECURITY;
  `);
  console.log("Migration 8 complete: push_subscriptions, user_settings, push_sent created with RLS.");
  await pool.end();
}

migrate().catch((err) => {
  console.error("Migration failed:", err.message);
  process.exit(1);
});
