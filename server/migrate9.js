require("dotenv").config();
const pool = require("./db");

// Demo account bookkeeping (a single row, id = 1):
// last_reset - the day (Israel time) the demo data was last re-seeded
// ai_day / ai_calls - how many AI requests the demo made that day
async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS demo_state (
      id         INTEGER PRIMARY KEY CHECK (id = 1),
      last_reset DATE,
      ai_day     DATE,
      ai_calls   INTEGER NOT NULL DEFAULT 0
    );
    ALTER TABLE demo_state ENABLE ROW LEVEL SECURITY;
  `);
  console.log("Migration 9 complete: demo_state created with RLS.");
  await pool.end();
}

migrate().catch((err) => {
  console.error("Migration failed:", err.message);
  process.exit(1);
});
