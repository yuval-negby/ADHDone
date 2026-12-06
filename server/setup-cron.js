require("dotenv").config();
const pool = require("./db");

// Schedules the Supabase cron job that drives push reminders: every minute,
// Postgres (pg_cron + pg_net) POSTs to the API's /api/push/tick with the
// shared CRON_SECRET. Run once after CRON_SECRET is set on Vercel; running it
// again replaces the job (e.g. after rotating the secret).
const JOB = "adhdone-push-tick";
const URL = process.env.PUSH_TICK_URL || "https://adhdone-api.vercel.app/api/push/tick";

async function setup() {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("CRON_SECRET is not set in .env");
  await pool.query("CREATE EXTENSION IF NOT EXISTS pg_cron");
  await pool.query("CREATE EXTENSION IF NOT EXISTS pg_net");
  await pool.query("SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = $1", [JOB]);
  const command = `SELECT net.http_post(
    url := ${pg(URL)},
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', ${pg("Bearer " + secret)}),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  )`;
  await pool.query("SELECT cron.schedule($1, '* * * * *', $2)", [JOB, command]);
  // Keep pg_cron's own run history from growing forever
  await pool.query("SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'adhdone-cron-cleanup'");
  await pool.query(`SELECT cron.schedule('adhdone-cron-cleanup', '0 3 * * *',
    $$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days'$$)`);
  console.log(`Cron job "${JOB}" scheduled every minute -> ${URL}`);
  await pool.end();
}

// Quote a value as a SQL string literal
function pg(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

setup().catch((err) => {
  console.error("Cron setup failed:", err.message);
  process.exit(1);
});
