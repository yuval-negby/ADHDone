// Shared setup for the API tests. Require this FIRST in every test file,
// before anything that loads db.js.
//
// The tests run against a separate, disposable Postgres database (default
// "adhdone_test" on localhost; CI starts one in a container). They must never
// touch the real Supabase database, so this file switches it off before
// db.js is loaded, and refuses to run if the connection isn't the test DB.
const fs = require("node:fs");
const path = require("node:path");

const TEST_DB = process.env.TEST_DB_NAME || "adhdone_test";
process.env.SUPABASE_DB_HOST = ""; // dotenv never overrides a variable that is already set
process.env.DB_NAME = TEST_DB;
process.env.DB_HOST ||= "localhost";
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });

const { Client } = require("pg");
const express = require("express");
const pool = require("../db");

function adminClient(database) {
  return new Client({
    host: process.env.DB_HOST, port: process.env.DB_PORT || 5432,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database,
  });
}

// Create the test database if needed, apply schema.sql, and empty every table
async function resetDatabase() {
  const admin = adminClient("postgres");
  await admin.connect();
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [TEST_DB]);
  if (exists.rows.length === 0) await admin.query(`CREATE DATABASE "${TEST_DB}"`);
  await admin.end();

  const { rows } = await pool.query("SELECT current_database() AS db");
  if (rows[0].db !== TEST_DB) throw new Error(`Refusing to run tests against database "${rows[0].db}"`);

  await pool.query(fs.readFileSync(path.join(__dirname, "..", "schema.sql"), "utf8"));
  await pool.query(`TRUNCATE tasks, schedules, user_approvals, notes, push_subscriptions,
                    user_settings, push_sent, demo_state RESTART IDENTITY CASCADE`);
}

// An Express app with `router` mounted at `mountPath`, where the signed-in
// user is whoever the request's x-test-user header names (default "user-a")
function appWithUser(mountPath, router) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: req.headers["x-test-user"] || "user-a" };
    next();
  });
  app.use(mountPath, router);
  return app;
}

// Start `app` on a free port; returns a fetch-based caller and a close()
async function serve(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://localhost:${server.address().port}`;
  async function call(method, url, { body, user, token, headers = {} } = {}) {
    const res = await fetch(base + url, {
      method,
      headers: {
        "content-type": "application/json",
        ...(user && { "x-test-user": user }),
        ...(token && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, body: json, headers: res.headers };
  }
  return { call, close: () => new Promise((r) => server.close(r)) };
}

module.exports = { pool, resetDatabase, appWithUser, serve };
