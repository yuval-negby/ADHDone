const { pool, resetDatabase, serve } = require("./helpers");
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.DEMO_ENABLED = "true";
process.env.DEMO_JWT_SECRET = "test-demo-secret-0123456789abcdef";
const demo = require("../demo");
const app = require("../index"); // the real app, with the real auth middleware

let api, limitApi, token;
before(async () => {
  await resetDatabase();
  api = await serve(app);
  // A stand-in for an AI route, to test the daily limit without calling Claude
  const limited = express();
  limited.use((req, _res, next) => { req.user = req.headers["x-demo"] ? { id: "demo", demo: true } : { id: "real" }; next(); });
  limited.post("/ai", demo.aiLimit(pool), (_req, res) => res.json({ ran: true }));
  limitApi = await serve(limited);
});
after(async () => {
  await api.close();
  await limitApi.close();
  await pool.end();
});

describe("demo session", () => {
  test("is offered and starts with sample data", async () => {
    assert.deepEqual((await api.call("GET", "/api/demo")).body, { enabled: true });
    const session = await api.call("POST", "/api/demo/session");
    assert.equal(session.status, 200);
    token = session.body.access_token;

    const tasks = (await api.call("GET", "/api/tasks", { token })).body;
    assert.ok(tasks.length > 5);
    assert.ok(tasks.every((t) => t.user_id === "demo"));
    assert.equal((await api.call("GET", "/api/notes", { token })).body.length, 3);
    const today = (await api.call("GET", `/api/schedules/for-date?date=${demo.localDate(0)}`, { token })).body;
    assert.equal(today.length, 1);
  });

  test("reminders are not available", async () => {
    assert.equal((await api.call("GET", "/api/push/settings", { token })).status, 403);
  });

  test("changes last for the day, and are wiped the next day", async () => {
    const note = (await api.call("POST", "/api/notes", { token, body: { title: "visitor" } })).body;
    await api.call("POST", "/api/demo/session"); // another visitor, same day
    assert.equal((await api.call("GET", "/api/notes", { token })).body.length, 4);

    await pool.query("UPDATE demo_state SET last_reset = '2000-01-01'");
    await api.call("POST", "/api/demo/session"); // first visitor of a new day
    const notes = (await api.call("GET", "/api/notes", { token })).body;
    assert.equal(notes.length, 3);
    assert.ok(!notes.some((n) => n.id === note.id));
  });
});

describe("demo tokens can't be abused", () => {
  const sign = (payload, secret, opts = {}) => jwt.sign(payload, secret, { algorithm: "HS256", ...opts });

  test("a token signed with another key is rejected", async () => {
    const forged = sign({ sub: "demo", demo: true }, "not-the-secret");
    assert.equal((await api.call("GET", "/api/tasks", { token: forged })).status, 401);
  });
  test("the demo key can't be used to act as a real user", async () => {
    const t = sign({ sub: "real-user-id", demo: true }, process.env.DEMO_JWT_SECRET);
    assert.equal((await api.call("GET", "/api/tasks", { token: t })).status, 401);
  });
  test("unsigned and expired tokens are rejected", async () => {
    const unsigned = jwt.sign({ sub: "demo", demo: true }, "", { algorithm: "none" });
    assert.equal((await api.call("GET", "/api/tasks", { token: unsigned })).status, 401);
    const expired = sign({ sub: "demo", demo: true }, process.env.DEMO_JWT_SECRET, { expiresIn: -10 });
    assert.equal((await api.call("GET", "/api/tasks", { token: expired })).status, 401);
  });
});

describe("daily AI limit", () => {
  const ai = async (isDemo) =>
    (await limitApi.call("POST", "/ai", { headers: isDemo ? { "x-demo": "1" } : {} })).status;

  test("caps the demo and resets the next day; real users are never capped", async () => {
    process.env.DEMO_AI_DAILY_LIMIT = "2";
    await pool.query("UPDATE demo_state SET ai_calls = 0, ai_day = $1", [demo.localDate(0)]);
    assert.deepEqual([await ai(true), await ai(true), await ai(true)], [200, 200, 429]);
    assert.equal(await ai(false), 200);
    await pool.query("UPDATE demo_state SET ai_day = '2000-01-01'");
    assert.equal(await ai(true), 200);
  });
});

describe("kill switch", () => {
  test("turning the demo off hides it and refuses existing tokens", async () => {
    process.env.DEMO_ENABLED = "false";
    assert.deepEqual((await api.call("GET", "/api/demo")).body, { enabled: false });
    assert.equal((await api.call("POST", "/api/demo/session")).status, 404);
    assert.equal((await api.call("GET", "/api/tasks", { token })).status, 401);
    process.env.DEMO_ENABLED = "true";
  });
});
