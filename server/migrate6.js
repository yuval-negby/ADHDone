require("dotenv").config();
const pool = require("./db");

// Security hardening + manual approval of new users.
//
// RLS: Supabase exposes public tables through its REST API using the
// publishable key, which ships in the frontend. With RLS enabled and no
// policies, that API can't read or write these tables at all. The Express
// server connects as the table owner, which bypasses RLS, so it is unaffected.
//
// user_approvals: every signed-in user gets a row (approved = false) on their
// first request; the server rejects requests until it is set to true, e.g. in
// the Supabase Table Editor.
async function migrate() {
  await pool.query(`
    ALTER TABLE tasks     ENABLE ROW LEVEL SECURITY;
    ALTER TABLE schedules ENABLE ROW LEVEL SECURITY;

    CREATE TABLE IF NOT EXISTS user_approvals (
      user_id    TEXT PRIMARY KEY,
      email      TEXT,
      approved   BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE user_approvals ENABLE ROW LEVEL SECURITY;
  `);
  console.log("Migration 6 complete: RLS enabled, user_approvals created.");
  await pool.end();
}

migrate().catch((err) => {
  console.error("Migration failed:", err.message);
  process.exit(1);
});
