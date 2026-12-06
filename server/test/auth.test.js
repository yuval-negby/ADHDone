const { pool, resetDatabase, serve } = require("./helpers");
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const app = require("../index");

let api;
before(async () => {
  await resetDatabase();
  api = await serve(app);
});
after(async () => {
  await api.close();
  await pool.end();
});

for (const route of ["/api/tasks", "/api/notes", "/api/schedules/today", "/api/push/settings"]) {
  test(`${route} requires a login`, async () => {
    assert.equal((await api.call("GET", route)).status, 401);
    assert.equal((await api.call("GET", route, { token: "not-a-jwt" })).status, 401);
  });
}

test("the AI schedule builder requires a login", async () => {
  assert.equal((await api.call("POST", "/api/breakdown", { body: { flexibleTasks: [{ title: "x" }] } })).status, 401);
});

test("CORS only allows the app's own site", async () => {
  const ours = await api.call("GET", "/api/demo", { headers: { origin: "https://adhdone-lyart.vercel.app" } });
  assert.equal(ours.headers.get("access-control-allow-origin"), "https://adhdone-lyart.vercel.app");
  const other = await api.call("GET", "/api/demo", { headers: { origin: "https://evil.example" } });
  assert.equal(other.headers.get("access-control-allow-origin"), null);
});
