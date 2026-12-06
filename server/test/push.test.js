const { pool, resetDatabase, serve } = require("./helpers");
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const webpush = require("web-push");

// Test keys; nothing is really sent (transport.send is replaced below)
const keys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = keys.publicKey;
process.env.VAPID_PRIVATE_KEY = keys.privateKey;
process.env.CRON_SECRET = "test-cron-secret-0123456789";

const push = require("../push");
const { router, tick } = require("../routes/push");

const sent = [];
push.transport.send = async (sub, payload) => { sent.push({ endpoint: sub.endpoint, ...JSON.parse(payload) }); };

describe("reminder timing", () => {
  // 07:00 UTC = 09:00 in Jerusalem (UTC+2 in December)
  const now = push.wallClockMinutes(new Date("2026-12-07T07:00:00Z"), "Asia/Jerusalem");
  const due = (blocks, { lead = 5, date = "2026-12-07", at = now } = {}) =>
    push.dueReminders({ schedules: [{ id: 1, date, blocks }], lead, nowMinutes: at }).map((d) => d.block.title);
  const block = (start, extra = {}) => ({ title: "Block", start_time: start, type: "flexible", ...extra });

  test("converts to the user's time zone", () => {
    assert.equal(now % 1440, 9 * 60);
    assert.equal(push.wallClockMinutes(new Date("2026-12-07T07:00:00Z"), "America/New_York") % 1440, 2 * 60);
  });
  test("sends exactly `lead` minutes before the block", () => {
    assert.equal(due([block("09:05")]).length, 1);
    assert.equal(due([block("09:06")]).length, 0);
    assert.equal(due([block("09:00")], { lead: 0 }).length, 1);
  });
  test("catches up on reminders up to 10 minutes late, then gives up", () => {
    assert.equal(due([block("08:55")]).length, 1);
    assert.equal(due([block("08:54")]).length, 0);
  });
  test("skips breaks, finished blocks and muted blocks", () => {
    assert.equal(due([block("09:05", { type: "break" })]).length, 0);
    assert.equal(due([block("09:05", { done: true })]).length, 0);
    assert.equal(due([block("09:05", { notify: false })]).length, 0);
  });
  test("ignores other days", () => {
    assert.equal(due([block("09:05")], { date: "2026-12-08" }).length, 0);
  });
  test("works across midnight", () => {
    const late = push.wallClockMinutes(new Date("2026-12-07T21:55:00Z"), "Asia/Jerusalem"); // 23:55
    assert.equal(due([block("00:05")], { date: "2026-12-08", lead: 15, at: late }).length, 1);
  });
  test("builds a readable notification", () => {
    const p = push.reminderPayload({ title: "Gym", start_time: "17:00", end_time: "18:00", tip: "Pack the bag" }, 5);
    assert.equal(p.title, "In 5 min: Gym");
    assert.equal(p.body, "5:00 PM – 6:00 PM · Pack the bag");
  });
});

describe("reminder API and cron tick", () => {
  let api;
  const endpoint = "https://push.example.invalid/device-1";
  before(async () => {
    await resetDatabase();
    const app = express();
    app.use(express.json());
    app.post("/api/push/tick", tick);
    app.use("/api/push", (req, _res, next) => { req.user = { id: req.headers["x-test-user"] || "user-a" }; next(); }, router);
    api = await serve(app);
  });
  after(async () => {
    await api.close();
    await pool.end();
  });

  test("settings default to 5 minutes and validate the lead time", async () => {
    const res = await api.call("GET", "/api/push/settings");
    assert.equal(res.body.lead_minutes, 5);
    assert.equal(res.body.public_key, keys.publicKey);
    assert.equal((await api.call("PUT", "/api/push/settings", { body: { lead_minutes: 7 } })).status, 400);
    assert.equal((await api.call("PUT", "/api/push/settings", { body: { lead_minutes: 0, timezone: "Asia/Jerusalem" } })).status, 200);
  });

  test("rejects malformed subscriptions", async () => {
    const res = await api.call("POST", "/api/push/subscribe", { body: { subscription: { endpoint: "http://insecure", keys: { p256dh: "a", auth: "b" } } } });
    assert.equal(res.status, 400);
  });

  test("the tick needs the cron secret", async () => {
    assert.equal((await api.call("POST", "/api/push/tick")).status, 401);
    assert.equal((await api.call("POST", "/api/push/tick", { token: "wrong" })).status, 401);
  });

  test("the tick sends a due reminder once, and skips muted blocks", async () => {
    await api.call("POST", "/api/push/subscribe", {
      body: { subscription: { endpoint, keys: { p256dh: "key", auth: "auth" } }, timezone: "Asia/Jerusalem" },
    });
    // A block starting this minute, Jerusalem time (lead is 0 from the test above)
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const blocks = [
      { title: "Write report", start_time: `${parts.hour}:${parts.minute}`, end_time: "23:59", type: "flexible", tip: "" },
      { title: "Muted", start_time: `${parts.hour}:${parts.minute}`, end_time: "23:59", type: "fixed", notify: false },
    ];
    await pool.query("INSERT INTO schedules (date, blocks, user_id) VALUES ($1, $2, 'user-a')",
      [`${parts.year}-${parts.month}-${parts.day}`, JSON.stringify(blocks)]);

    sent.length = 0;
    const first = await api.call("POST", "/api/push/tick", { token: process.env.CRON_SECRET });
    assert.equal(first.status, 200);
    assert.deepEqual(sent.map((s) => s.title), ["Now: Write report"]);

    sent.length = 0;
    await api.call("POST", "/api/push/tick", { token: process.env.CRON_SECRET });
    assert.equal(sent.length, 0, "a second tick must not resend");
  });

  test("test notification and unsubscribe", async () => {
    const res = await api.call("POST", "/api/push/test");
    assert.equal(res.body.delivered, 1);
    assert.equal((await api.call("DELETE", "/api/push/subscribe", { body: { endpoint } })).status, 200);
    const left = await pool.query("SELECT 1 FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
    assert.equal(left.rows.length, 0);
  });
});
