const express = require("express");
const crypto = require("crypto");
const pool = require("../db");
const push = require("../push");

const router = express.Router();
const MAX_DEVICES = 10;

function saveTimezone(userId, timezone) {
  if (!push.isValidTimeZone(timezone)) return Promise.resolve();
  return pool.query(
    `INSERT INTO user_settings (user_id, timezone) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET timezone = EXCLUDED.timezone`,
    [userId, timezone]
  );
}

// GET /api/push/settings — what the settings panel needs
router.get("/settings", async (req, res) => {
  try {
    const result = await pool.query("SELECT notify_lead_minutes FROM user_settings WHERE user_id = $1", [req.user.id]);
    res.json({
      lead_minutes: result.rows[0]?.notify_lead_minutes ?? 5,
      lead_choices: push.LEAD_CHOICES,
      public_key: process.env.VAPID_PUBLIC_KEY || null,
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to load reminder settings." });
  }
});

// PUT /api/push/settings  { lead_minutes, timezone? }
router.put("/settings", async (req, res) => {
  const { lead_minutes, timezone } = req.body;
  if (!push.LEAD_CHOICES.includes(lead_minutes)) {
    return res.status(400).json({ error: `lead_minutes must be one of ${push.LEAD_CHOICES.join(", ")}.` });
  }
  try {
    await pool.query(
      `INSERT INTO user_settings (user_id, notify_lead_minutes) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET notify_lead_minutes = EXCLUDED.notify_lead_minutes`,
      [req.user.id, lead_minutes]
    );
    await saveTimezone(req.user.id, timezone);
    res.json({ lead_minutes });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to save reminder settings." });
  }
});

// POST /api/push/subscribe  { subscription: PushSubscription JSON, timezone }
router.post("/subscribe", async (req, res) => {
  const { subscription, timezone } = req.body;
  const endpoint = subscription?.endpoint;
  const { p256dh, auth } = subscription?.keys || {};
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://") || endpoint.length > 1000 ||
      typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) {
    return res.status(400).json({ error: "Invalid push subscription." });
  }
  try {
    const count = await pool.query("SELECT COUNT(*)::int AS n FROM push_subscriptions WHERE user_id = $1 AND endpoint <> $2", [req.user.id, endpoint]);
    if (count.rows[0].n >= MAX_DEVICES) {
      return res.status(400).json({ error: `Reminders are already on for ${MAX_DEVICES} devices.` });
    }
    // A device belongs to whoever subscribed on it last
    await pool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
      [req.user.id, endpoint, p256dh, auth]
    );
    await saveTimezone(req.user.id, timezone);
    res.status(201).json({ subscribed: true });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to turn on reminders." });
  }
});

// DELETE /api/push/subscribe  { endpoint }
router.delete("/subscribe", async (req, res) => {
  const { endpoint } = req.body || {};
  if (typeof endpoint !== "string") return res.status(400).json({ error: "endpoint is required." });
  try {
    await pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2", [endpoint, req.user.id]);
    res.json({ subscribed: false });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to turn off reminders." });
  }
});

// POST /api/push/test — send a sample reminder to this user's devices
router.post("/test", async (req, res) => {
  if (!push.configure()) return res.status(503).json({ error: "Reminders aren't set up on the server yet." });
  try {
    const subs = await pool.query("SELECT * FROM push_subscriptions WHERE user_id = $1", [req.user.id]);
    if (subs.rows.length === 0) return res.status(400).json({ error: "Reminders aren't on for any device yet." });
    const delivered = await push.sendToUser(pool, subs.rows, {
      title: "Reminders are working",
      body: "You'll get a heads-up before each block of your saved schedule.",
      tag: "test",
      url: "/?tab=schedule",
    });
    res.json({ delivered });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to send a test reminder." });
  }
});

// POST /api/push/tick — called every minute by the Supabase cron job.
// Not behind user auth; protected by the shared CRON_SECRET instead.
async function tick(req, res) {
  const secret = process.env.CRON_SECRET;
  const given = (req.get("authorization") || "").replace(/^Bearer /, "");
  const ok = secret && given.length === secret.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return res.status(401).json({ error: "Unauthorized." });
  try {
    res.json(await push.sendDueReminders(pool));
  } catch (err) {
    console.error("Tick failed:", err.message);
    res.status(500).json({ error: "Tick failed." });
  }
}

module.exports = { router, tick };
