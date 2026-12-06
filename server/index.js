require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { generateJSON, scheduleSchema } = require("./ai");
const auth = require("./middleware/auth");
const pool = require("./db");
const demo = require("./demo");

const app = express();
const port = process.env.PORT || 3001;

// Only the app's own site (and local dev servers) may call this API from a
// browser. Extra origins can be added via CORS_ORIGINS (comma-separated).
const allowedOrigins = [
  "https://adhdone-lyart.vercel.app",
  "http://localhost:5173", // vite dev
  "http://localhost:4173", // vite preview
  ...(process.env.CORS_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean),
];
app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

const tasksRouter = require("./routes/tasks");
app.use("/api/tasks", auth, tasksRouter);

const schedulesRouter = require("./routes/schedules");
app.use("/api/schedules", auth, schedulesRouter);

const notesRouter = require("./routes/notes");
app.use("/api/notes", auth, notesRouter);

// The cron tick authenticates with CRON_SECRET, so it is mounted before auth
const push = require("./routes/push");
app.post("/api/push/tick", push.tick);
app.use("/api/push", auth, demo.notForDemo, push.router);

// Public demo: is it on, and a demo session for "Try the demo"
app.get("/api/demo", (req, res) => res.json({ enabled: demo.isEnabled() }));
app.post("/api/demo/session", async (req, res) => {
  if (!demo.isEnabled()) return res.status(404).json({ error: "The demo is turned off." });
  try {
    await demo.ensureFresh(pool);
    res.json({ access_token: demo.issueToken() });
  } catch (err) {
    console.error("Demo session failed:", err.message);
    res.status(500).json({ error: "Couldn't start the demo. Please try again." });
  }
});

app.post("/api/breakdown", auth, demo.aiLimit(pool), async (req, res) => {
  const { fixedTasks = [], flexibleTasks = [], mood, moodNote, requests, dayStart = "08:00", dayEnd = "22:00" } = req.body;

  if (fixedTasks.length === 0 && flexibleTasks.length === 0) {
    return res.status(400).json({ error: "At least one task is required." });
  }

  const fixedList = fixedTasks.length > 0
    ? fixedTasks.map((t) =>
        `- "${t.title}" from ${t.start_time} ${t.overnight === "starts" ? "until the end of the day (midnight)" : `to ${t.end_time}`}${t.notes ? ` (note: ${t.notes})` : ""}`
      ).join("\n")
    : "None";

  const flexibleList = flexibleTasks.length > 0
    ? flexibleTasks.map((t) =>
        `- "${t.title}"${t.notes ? ` (note: ${t.notes})` : ""}`
      ).join("\n")
    : "None";

  const prompt = `
You are an assistant helping someone with ADHD build a realistic time-based schedule for their day.

The user's day runs from ${dayStart} to ${dayEnd}.
Their current mood is: "${mood || "neutral"}"${moodNote ? `\nMore about how they feel: "${moodNote}"` : ""}${requests ? `\nSpecific requests from the user: "${requests}"` : ""}

FIXED tasks (already have set times — do not move these):
${fixedList}

FLEXIBLE tasks (need to be placed in the gaps between fixed tasks):
${flexibleList}

Instructions:
- Keep fixed tasks exactly at their specified times.
- Estimate task durations REALISTICALLY. A quick task like "call mom" = 10-15 min. A focused work session like "write essay section" = 45-90 min. Do not artificially cap everything at 20 minutes.
- If a flexible task is complex, you may split it into 2-3 sessions spread across the day (e.g. "check bugs - morning session" and "check bugs - afternoon session") rather than cramming it all at once.
- FILL THE DAY. Spread tasks across the full ${dayStart}–${dayEnd} window. Do not cluster everything in the morning and leave hours empty. No single gap between tasks should exceed 90 minutes unless it is blocked by a fixed task.
- Fit the energy level to the mood: if tired or low energy, start with easier tasks and save demanding ones for when energy peaks mid-morning; if motivated or focused, front-load demanding work.
- Do not schedule anything outside ${dayStart}–${dayEnd}.

STRICT rules for breaks:
- Never place two breaks next to each other. A break must always be separated from another break by at least one real task.
- Do not add meal breaks (breakfast, lunch, dinner) as separate items. Leave meal time as an unscheduled gap — the user will eat when they want.
- Only add a break if there is a gap of 90+ minutes between tasks. One break per gap maximum. If mood is "tired" or "low energy", the break can be 30–45 min. If mood is "motivated" or "focused", keep it to 15–20 min.
- Never add "relax", "free time", "evening relaxation", "wind down", or leisure blocks. Leave empty time empty.

Return the schedule blocks in chronological order in the "blocks" array. Each block has:
- "title": the task or step name
- "start_time": "HH:MM" (24h format)
- "end_time": "HH:MM" (24h format)
- "type": "fixed", "flexible", or "break"
- "tip": short ADHD-friendly tip (empty string for fixed tasks and breaks)

`;

  try {
    const { blocks } = await generateJSON(prompt, scheduleSchema);
    res.json({ schedule: blocks });
  } catch (err) {
    console.error("AI error:", err.message);
    res.status(500).json({ error: "Failed to build the schedule." });
  }
});

// Run as a normal server locally (`node index.js`); on Vercel the app is
// imported by api/index.js and run as a serverless function instead.
if (require.main === module) {
  app.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
  });
}

module.exports = app;
