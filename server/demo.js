// Public demo account, so people can try the app without signing up.
//
// - Turned on/off with DEMO_ENABLED=true on the server. When off, the demo
//   button disappears and every demo request is refused.
// - "Try the demo" gets a short-lived token signed with DEMO_JWT_SECRET
//   (HS256). It is a separate key and algorithm from Supabase's (ES256), so a
//   demo token can never pass as a real user's token, or the other way around.
// - All demo visitors share one user id. Its data is wiped and re-seeded on the
//   first demo visit of each day (Israel time), so nobody's changes stick.
// - AI calls by the demo are capped per day (DEMO_AI_DAILY_LIMIT, default 20)
//   to keep the Anthropic bill bounded.
const jwt = require("jsonwebtoken");

const DEMO_USER_ID = "demo";
const TIME_ZONE = "Asia/Jerusalem";
const TOKEN_TTL = "4h";

const isEnabled = () => process.env.DEMO_ENABLED === "true" && !!process.env.DEMO_JWT_SECRET;

const dailyLimit = () => {
  const n = parseInt(process.env.DEMO_AI_DAILY_LIMIT, 10);
  return Number.isFinite(n) && n >= 0 ? n : 20;
};

function issueToken() {
  return jwt.sign({ sub: DEMO_USER_ID, demo: true }, process.env.DEMO_JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: TOKEN_TTL,
  });
}

// Returns the demo user, or null if `token` isn't a valid demo token
function verifyToken(token) {
  if (!isEnabled()) return null;
  try {
    const payload = jwt.verify(token, process.env.DEMO_JWT_SECRET, { algorithms: ["HS256"] });
    return payload.demo === true && payload.sub === DEMO_USER_ID ? { id: DEMO_USER_ID, demo: true } : null;
  } catch {
    return null;
  }
}

// "YYYY-MM-DD" in Israel, `offset` days from today
function localDate(offset = 0) {
  const d = new Date(Date.now() + offset * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(d);
}

// ---------- seed data ----------

async function seed(client) {
  const today = localDate(0);
  const insertTask = async (t) => {
    const r = await client.query(
      `INSERT INTO tasks (title, notes, due_date, recurrence, recurrence_days, task_type,
                          start_time, end_time, recurrence_weekdays, priority, parent_id, status, user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [t.title, t.notes || null, t.due_date || null, t.recurrence || "none", t.recurrence_days || null,
       t.task_type || "flexible", t.start_time || null, t.end_time || null, t.recurrence_weekdays || null,
       t.priority || null, t.parent_id || null, t.status || "pending", DEMO_USER_ID]
    );
    return r.rows[0].id;
  };

  // Flexible tasks
  const report = await insertTask({
    title: "Finish the quarterly report", notes: "Section 3 still needs the new numbers",
    due_date: localDate(3), priority: "high",
  });
  await insertTask({ title: "Outline the sections", parent_id: report, status: "done" });
  await insertTask({ title: "Collect the Q3 numbers", parent_id: report });
  await insertTask({ title: "Write the summary", parent_id: report, notes: "Keep it under a page" });
  await insertTask({ title: "Call the bank about the card", due_date: localDate(-1), priority: "medium" });
  await insertTask({ title: "Go to the gym", recurrence: "weekly", priority: "low" });
  await insertTask({ title: "Reply to Dana's email" });
  await insertTask({ title: "Book a dentist appointment", due_date: localDate(7) });
  await insertTask({ title: "Clean the kitchen", notes: "Just the counters and the sink is enough" });
  await insertTask({ title: "Buy groceries", status: "done" });
  await insertTask({ title: "Pay the electricity bill", status: "done" });

  // Fixed tasks
  await insertTask({ title: "Sleep", task_type: "fixed", recurrence: "daily", start_time: "23:30", end_time: "07:30" });
  await insertTask({
    title: "Team stand-up", task_type: "fixed", recurrence: "custom", recurrence_weekdays: "[0,1,2,3,4]",
    start_time: "10:00", end_time: "10:30",
  });

  // Today's saved schedule
  const blocks = [
    { title: "Sleep", start_time: "00:00", end_time: "07:30", type: "fixed", tip: "", done: true },
    { title: "Reply to Dana's email", start_time: "08:30", end_time: "08:50", type: "flexible", tip: "Set a 20-minute timer and send it as is.", done: true },
    { title: "Collect the Q3 numbers", start_time: "09:00", end_time: "09:55", type: "flexible", tip: "Start with the sheet you already have open.", done: false },
    { title: "Team stand-up", start_time: "10:00", end_time: "10:30", type: "fixed", tip: "", done: false },
    { title: "Break", start_time: "10:30", end_time: "10:45", type: "break", tip: "", done: false },
    { title: "Write the summary", start_time: "10:45", end_time: "12:00", type: "flexible", tip: "Write badly first; fix it later.", done: false },
    { title: "Lunch", start_time: "12:00", end_time: "12:45", type: "break", tip: "", done: false },
    { title: "Call the bank about the card", start_time: "13:00", end_time: "13:20", type: "flexible", tip: "Have the card in front of you before you dial.", done: false },
    { title: "Go to the gym", start_time: "17:30", end_time: "18:30", type: "flexible", tip: "Pack the bag now so future-you just grabs it.", done: false },
    { title: "Sleep", start_time: "23:30", end_time: "00:00", type: "fixed", tip: "", done: false },
  ];
  // Saved for today and tomorrow (the app opens on tomorrow's plan)
  for (const date of [today, localDate(1)]) {
    await client.query(
      "INSERT INTO schedules (date, mood, blocks, user_id) VALUES ($1, $2, $3, $4)",
      [date, "focused", JSON.stringify(blocks), DEMO_USER_ID]
    );
  }

  // Notes
  const notes = [
    { title: "Weekend ideas", body: "Hike at the reservoir\nTry the new ramen place\nCall grandma", pinned: true },
    { title: "Groceries", body: "☑ Milk\n☐ Eggs\n☐ Bread\n☐ Coffee", pinned: false },
    { title: "", body: "Idea: put the gym bag by the door the night before, so there's one less decision in the morning.", pinned: false },
  ];
  for (const n of notes) {
    await client.query("INSERT INTO notes (user_id, title, body, pinned) VALUES ($1, $2, $3, $4)",
      [DEMO_USER_ID, n.title, n.body, n.pinned]);
  }
}

// Wipe and re-seed the demo data if it hasn't been reset today
async function ensureFresh(pool) {
  const today = localDate(0);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO demo_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
    // Row lock: two visitors arriving together can't both reset
    const state = await client.query("SELECT last_reset FROM demo_state WHERE id = 1 FOR UPDATE");
    if (state.rows[0].last_reset !== today) {
      await client.query("DELETE FROM tasks WHERE user_id = $1", [DEMO_USER_ID]);
      await client.query("DELETE FROM schedules WHERE user_id = $1", [DEMO_USER_ID]);
      await client.query("DELETE FROM notes WHERE user_id = $1", [DEMO_USER_ID]);
      await seed(client);
      await client.query("UPDATE demo_state SET last_reset = $1, ai_day = $1, ai_calls = 0 WHERE id = 1", [today]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Middleware for routes that call Claude: counts the demo's calls for today
// and refuses once the daily limit is reached. Real users pass straight through.
function aiLimit(pool) {
  return async (req, res, next) => {
    if (!req.user?.demo) return next();
    const today = localDate(0);
    try {
      const r = await pool.query(
        `INSERT INTO demo_state (id, ai_day, ai_calls) VALUES (1, $1, 1)
         ON CONFLICT (id) DO UPDATE SET
           ai_calls = CASE WHEN demo_state.ai_day = $1 THEN demo_state.ai_calls + 1 ELSE 1 END,
           ai_day = $1
         RETURNING ai_calls`,
        [today]
      );
      if (r.rows[0].ai_calls > dailyLimit()) {
        return res.status(429).json({
          error: "The demo has used up today's AI requests. Everything else still works, and AI is available again tomorrow.",
          code: "demo_ai_limit",
        });
      }
      next();
    } catch (err) {
      console.error("Demo AI limit check failed:", err.message);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  };
}

// Middleware for features that make no sense for a shared account
function notForDemo(req, res, next) {
  if (req.user?.demo) return res.status(403).json({ error: "This isn't available in the demo.", code: "demo_forbidden" });
  next();
}

module.exports = { DEMO_USER_ID, isEnabled, issueToken, verifyToken, ensureFresh, aiLimit, notForDemo, localDate };
