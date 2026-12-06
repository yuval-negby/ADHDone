const { pool, resetDatabase, appWithUser, serve } = require("./helpers");
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const tasksRouter = require("../routes/tasks");

let api;
before(async () => {
  await resetDatabase();
  api = await serve(appWithUser("/api/tasks", tasksRouter));
});
after(async () => {
  await api.close();
  await pool.end();
});

const fixed = (title, start, end, extra = {}) => ({
  title, task_type: "fixed", recurrence: "daily", start_time: start, end_time: end, ...extra,
});

test("a fixed task that crosses midnight is split into two days", async () => {
  await api.call("POST", "/api/tasks", { body: fixed("Sleep", "23:00", "07:00"), user: "sleeper" });
  const day = (await api.call("GET", "/api/tasks/for-date?date=2026-12-07", { user: "sleeper" })).body;
  assert.equal(day.length, 2);
  const [morning, evening] = day;
  assert.equal(morning.overnight, "continues");
  assert.equal(morning.start_time, "00:00:00");
  assert.equal(morning.end_time, "07:00:00");
  assert.equal(evening.overnight, "starts");
  assert.equal(evening.start_time, "23:00:00");
  assert.equal(evening.end_time, "00:00:00");
});

test("skipping a night removes both of its parts", async () => {
  const sleep = (await api.call("POST", "/api/tasks", { body: fixed("Sleep", "23:00", "07:00"), user: "skipper" })).body;
  const skip = await api.call("POST", `/api/tasks/${sleep.id}/skip`, { body: { date: "2026-12-07" }, user: "skipper" });
  assert.equal(skip.status, 200);

  // The evening of the 7th is gone...
  const dec7 = (await api.call("GET", "/api/tasks/for-date?date=2026-12-07", { user: "skipper" })).body;
  assert.deepEqual(dec7.map((t) => t.overnight), ["continues"]);
  // ...and so is the morning after it, on the 8th
  const dec8 = (await api.call("GET", "/api/tasks/for-date?date=2026-12-08", { user: "skipper" })).body;
  assert.deepEqual(dec8.map((t) => t.overnight), ["starts"]);
});

test("skip requires a date", async () => {
  const t = (await api.call("POST", "/api/tasks", { body: fixed("Gym", "18:00", "19:00") })).body;
  assert.equal((await api.call("POST", `/api/tasks/${t.id}/skip`, { body: {} })).status, 400);
});

test("custom weekdays only appear on those days", async () => {
  // 2026-12-06 is a Sunday (0), 2026-12-08 a Tuesday (2)
  await api.call("POST", "/api/tasks", {
    body: fixed("Stand-up", "10:00", "10:30", { recurrence: "custom", recurrence_weekdays: "[0]" }), user: "weekly",
  });
  assert.equal((await api.call("GET", "/api/tasks/for-date?date=2026-12-06", { user: "weekly" })).body.length, 1);
  assert.equal((await api.call("GET", "/api/tasks/for-date?date=2026-12-08", { user: "weekly" })).body.length, 0);
});

test("deleting a task also deletes its subtasks", async () => {
  const parent = (await api.call("POST", "/api/tasks", { body: { title: "Report" }, user: "parent" })).body;
  const sub = await api.call("POST", `/api/tasks/${parent.id}/subtask`, { body: { title: "Step 1" }, user: "parent" });
  assert.equal(sub.status, 201);
  assert.equal(sub.body.parent_id, parent.id);
  assert.equal((await api.call("DELETE", `/api/tasks/${parent.id}`, { user: "parent" })).status, 200);
  assert.equal((await api.call("GET", "/api/tasks", { user: "parent" })).body.length, 0);
});

test("can't add a subtask under someone else's task", async () => {
  const theirs = (await api.call("POST", "/api/tasks", { body: { title: "Theirs" }, user: "victim" })).body;
  const res = await api.call("POST", `/api/tasks/${theirs.id}/subtask`, { body: { title: "sneaky" }, user: "attacker" });
  assert.equal(res.status, 404);
  assert.equal((await api.call("GET", "/api/tasks", { user: "attacker" })).body.length, 0);
});

test("users only see and change their own tasks", async () => {
  const t = (await api.call("POST", "/api/tasks", { body: { title: "Mine" }, user: "alice" })).body;
  assert.equal((await api.call("GET", "/api/tasks", { user: "bob" })).body.length, 0);
  assert.equal((await api.call("PATCH", `/api/tasks/${t.id}`, { body: { title: "Bob's now" }, user: "bob" })).status, 404);
  assert.equal((await api.call("DELETE", `/api/tasks/${t.id}`, { user: "bob" })).status, 404);
});

test("a title is required", async () => {
  assert.equal((await api.call("POST", "/api/tasks", { body: { notes: "no title" } })).status, 400);
});
