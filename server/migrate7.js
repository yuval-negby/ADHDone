require("dotenv").config();
const pool = require("./db");

// Notes tab: free-form notes per user.
// RLS is enabled with no policies, like the other tables, so Supabase's public
// REST API can't touch it; the Express server (table owner) still can.
async function migrate() {
  await pool.query(`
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
    ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
  `);
  console.log("Migration 7 complete: notes table created with RLS.");
  await pool.end();
}

migrate().catch((err) => {
  console.error("Migration failed:", err.message);
  process.exit(1);
});
