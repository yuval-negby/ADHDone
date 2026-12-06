// Web Push reminders for schedule blocks.
//
// A Supabase cron job calls POST /api/push/tick every minute. Each tick finds
// blocks whose reminder time ("lead" minutes before the block starts, in the
// user's own time zone) has arrived, and sends one notification per block to
// every device the user turned reminders on for.
// web-push is loaded on first use, so a problem with it can only affect
// reminders, never the rest of the API
let webpushModule = null;
const webpush = () => (webpushModule ||= require("web-push"));

const LEAD_CHOICES = [0, 5, 10, 15];
// If a tick is late (cold start, cron hiccup), still send reminders that came
// due this many minutes ago; older ones are dropped rather than sent late.
const CATCH_UP_MINUTES = 10;

// The actual network send; tests replace transport.send
const transport = {
  send: (subscription, payload, options) => webpush().sendNotification(subscription, payload, options),
};

let configured = false;
function configure() {
  if (configured) return true;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;
  webpush().setVapidDetails(VAPID_SUBJECT || "https://adhdone-lyart.vercel.app", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  configured = true;
  return true;
}

function isValidTimeZone(tz) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// The wall-clock time in `tz` at instant `now`, as minutes since 1970-01-01
// (treating the wall clock as if it were UTC). Comparing these numbers is how
// we compare "now" with "09:00 on 2026-12-07" in the user's own time zone.
function wallClockMinutes(now, tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(now).map((p) => [p.type, p.value])
  );
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) / 60000;
}

function blockStartMinutes(date, time) {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  return Date.UTC(y, m - 1, d, h, min) / 60000;
}

// Should this block get a reminder at all? Breaks, finished blocks and blocks
// the user muted (notify: false) don't.
function wantsReminder(block) {
  return block.type !== "break" && !block.done && block.notify !== false && !!block.start_time;
}

// Identifies one reminder; editing a block's time or title gives it a new key,
// so the edited block is reminded again.
function blockKey(block) {
  return `${block.start_time.slice(0, 5)}|${block.title}`;
}

// The reminders that are due right now for one user.
// schedules: that user's latest saved schedule per date (dates near today).
function dueReminders({ schedules, lead, nowMinutes }) {
  const due = [];
  for (const schedule of schedules) {
    const blocks = typeof schedule.blocks === "string" ? JSON.parse(schedule.blocks) : schedule.blocks;
    for (const block of blocks || []) {
      if (!wantsReminder(block)) continue;
      const remindAt = blockStartMinutes(schedule.date, block.start_time) - lead;
      if (remindAt <= nowMinutes && nowMinutes - remindAt <= CATCH_UP_MINUTES) {
        due.push({ schedule, block, key: blockKey(block) });
      }
    }
  }
  return due;
}

function formatTime(time) {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

function reminderPayload(block, lead) {
  const when = lead === 0 ? "Now" : `In ${lead} min`;
  const range = block.end_time
    ? `${formatTime(block.start_time)} – ${formatTime(block.end_time)}`
    : formatTime(block.start_time);
  return {
    title: `${when}: ${block.title}`,
    body: block.tip ? `${range} · ${block.tip}` : range,
    tag: `block-${blockKey(block)}`,
    url: "/?tab=schedule",
  };
}

// Send to every device of a user; forget devices the push service says are gone.
async function sendToUser(pool, subscriptions, payload) {
  let delivered = 0;
  for (const sub of subscriptions) {
    try {
      await transport.send(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        // "high" makes Android deliver right away instead of batching it
        // until the phone wakes up (the default "normal" can arrive minutes late)
        { TTL: 60 * 30, urgency: "high" }
      );
      delivered++;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        await pool.query("DELETE FROM push_subscriptions WHERE id = $1", [sub.id]);
      } else {
        console.error("Push failed:", err.statusCode || err.message);
      }
    }
  }
  return delivered;
}

// One cron tick: send every reminder that is due, each exactly once.
async function sendDueReminders(pool, now = new Date()) {
  if (!configure()) throw new Error("VAPID keys are not configured.");

  const subs = await pool.query(
    `SELECT s.id, s.user_id, s.endpoint, s.p256dh, s.auth,
            COALESCE(u.notify_lead_minutes, 5) AS lead, COALESCE(u.timezone, 'UTC') AS timezone
     FROM push_subscriptions s LEFT JOIN user_settings u ON u.user_id = s.user_id`
  );
  if (subs.rows.length === 0) return { users: 0, sent: 0 };

  const users = new Map();
  for (const row of subs.rows) {
    if (!users.has(row.user_id)) users.set(row.user_id, { lead: row.lead, timezone: row.timezone, subs: [] });
    users.get(row.user_id).subs.push(row);
  }

  // Latest saved schedule per user and date, for yesterday..tomorrow (UTC),
  // which covers "today" in every time zone
  const schedules = await pool.query(
    `SELECT DISTINCT ON (user_id, date) id, user_id, date, blocks
     FROM schedules
     WHERE user_id = ANY($1) AND date BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE + 1
     ORDER BY user_id, date, created_at DESC`,
    [[...users.keys()]]
  );

  let sent = 0;
  for (const [userId, user] of users) {
    const tz = isValidTimeZone(user.timezone) ? user.timezone : "UTC";
    const due = dueReminders({
      schedules: schedules.rows.filter((s) => s.user_id === userId),
      lead: user.lead,
      nowMinutes: wallClockMinutes(now, tz),
    });
    for (const { schedule, block, key } of due) {
      // Claim the reminder first, so overlapping ticks can't both send it
      const claimed = await pool.query(
        "INSERT INTO push_sent (schedule_id, block_key) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1",
        [schedule.id, key]
      );
      if (claimed.rows.length === 0) continue;
      sent += await sendToUser(pool, user.subs, reminderPayload(block, user.lead));
    }
  }

  await pool.query("DELETE FROM push_sent WHERE sent_at < now() - interval '7 days'");
  return { users: users.size, sent };
}

module.exports = {
  transport,
  LEAD_CHOICES,
  configure,
  isValidTimeZone,
  wallClockMinutes,
  dueReminders,
  reminderPayload,
  sendToUser,
  sendDueReminders,
};
