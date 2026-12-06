const { pool, resetDatabase, appWithUser, serve } = require("./helpers");
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const notesRouter = require("../routes/notes");

let api;
before(async () => {
  await resetDatabase();
  api = await serve(appWithUser("/api/notes", notesRouter));
});
after(async () => {
  await api.close();
  await pool.end();
});

test("creates a note, trimming whitespace", async () => {
  const res = await api.call("POST", "/api/notes", { body: { title: "  Shopping ", body: "milk" } });
  assert.equal(res.status, 201);
  assert.equal(res.body.title, "Shopping");
  assert.equal(res.body.pinned, false);
});

test("rejects empty and oversized notes", async () => {
  assert.equal((await api.call("POST", "/api/notes", { body: { title: " ", body: "" } })).status, 400);
  assert.equal((await api.call("POST", "/api/notes", { body: { title: "x".repeat(201) } })).status, 400);
  assert.equal((await api.call("POST", "/api/notes", { body: { title: 42 } })).status, 400);
});

test("lists pinned notes first, then the most recently edited", async () => {
  const a = (await api.call("POST", "/api/notes", { body: { body: "older" }, user: "sorter" })).body;
  const b = (await api.call("POST", "/api/notes", { body: { body: "newer" }, user: "sorter" })).body;
  let list = (await api.call("GET", "/api/notes", { user: "sorter" })).body;
  assert.deepEqual(list.map((n) => n.id), [b.id, a.id]);

  await api.call("PATCH", `/api/notes/${a.id}`, { body: { pinned: true }, user: "sorter" });
  list = (await api.call("GET", "/api/notes", { user: "sorter" })).body;
  assert.deepEqual(list.map((n) => n.id), [a.id, b.id]);
});

test("edits text but refuses to leave a note empty", async () => {
  const note = (await api.call("POST", "/api/notes", { body: { title: "Draft" } })).body;
  const edited = await api.call("PATCH", `/api/notes/${note.id}`, { body: { title: "Final", body: "done" } });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.title, "Final");
  const emptied = await api.call("PATCH", `/api/notes/${note.id}`, { body: { title: "", body: "" } });
  assert.equal(emptied.status, 400);
});

test("one user can't read, edit or delete another user's notes", async () => {
  const note = (await api.call("POST", "/api/notes", { body: { title: "Private" }, user: "owner" })).body;
  assert.equal((await api.call("GET", "/api/notes", { user: "intruder" })).body.length, 0);
  assert.equal((await api.call("PATCH", `/api/notes/${note.id}`, { body: { title: "hacked" }, user: "intruder" })).status, 404);
  assert.equal((await api.call("DELETE", `/api/notes/${note.id}`, { user: "intruder" })).status, 404);
  const mine = (await api.call("GET", "/api/notes", { user: "owner" })).body;
  assert.equal(mine[0].title, "Private");
});

test("returns 404 for ids that aren't numbers", async () => {
  assert.equal((await api.call("PATCH", "/api/notes/abc", { body: { title: "x" } })).status, 404);
});

test("deletes a note", async () => {
  const note = (await api.call("POST", "/api/notes", { body: { title: "Temp" }, user: "deleter" })).body;
  assert.equal((await api.call("DELETE", `/api/notes/${note.id}`, { user: "deleter" })).status, 200);
  assert.equal((await api.call("GET", "/api/notes", { user: "deleter" })).body.length, 0);
});
