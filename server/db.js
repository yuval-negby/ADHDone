const { Pool, types } = require("pg");

// Return DATE columns as plain "YYYY-MM-DD" strings instead of
// Date objects. Without this, pg converts dates to UTC midnight
// which shifts the date backwards in timezones ahead of UTC.
types.setTypeParser(1082, (val) => val);

const pool = process.env.SUPABASE_DB_HOST
  ? new Pool({
      host: process.env.SUPABASE_DB_HOST,
      port: process.env.SUPABASE_DB_PORT || 5432,
      database: "postgres",
      user: process.env.SUPABASE_DB_USER || "postgres",
      password: process.env.SUPABASE_DB_PASSWORD,
      ssl: { rejectUnauthorized: false },
      // Each serverless instance gets its own pool; keep it tiny so many
      // instances don't exhaust the Supabase pooler's connection limit.
      max: process.env.VERCEL ? 1 : 10,
    })
  : new Pool({
      host: process.env.DB_HOST,
      port: process.env.DB_PORT,
      database: process.env.DB_NAME,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
    });

module.exports = pool;
