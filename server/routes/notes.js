const express = require("express");
const router = express.Router();
const pool = require("../db");

const MAX_TITLE = 200;
const MAX_BODY = 20000;

// Reject ids that aren't positive integers before they reach Postgres
router.param("id", (req, res, next, id) => {
  if (!/^\d+$/.test(id)) return res.status(404).json({ error: "Note not found." });
  next();
});

// Returns an error message, or null if the fields are valid
function validate({ title, body }) {
  if (title !== undefined && typeof title !== "string") return "title must be text.";
  if (body !== undefined && typeof body !== "string") return "body must be text.";
  if (title && title.length > MAX_TITLE) return `Title is too long (max ${MAX_TITLE} characters).`;
  if (body && body.length > MAX_BODY) return `Note is too long (max ${MAX_BODY} characters).`;
  return null;
}

// GET /api/notes — pinned first, then most recently edited
router.get("/", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT * FROM notes WHERE user_id = $1 ORDER BY pinned DESC, updated_at DESC",
      [req.user.id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to fetch notes." });
  }
});

// POST /api/notes  { title?, body? }
router.post("/", async (req, res) => {
  const invalid = validate({ title: req.body.title, body: req.body.body });
  if (invalid) return res.status(400).json({ error: invalid });
  const title = (req.body.title ?? "").trim();
  const body = (req.body.body ?? "").trim();
  if (!title && !body) return res.status(400).json({ error: "A note needs a title or some text." });
  try {
    const result = await pool.query(
      "INSERT INTO notes (user_id, title, body) VALUES ($1, $2, $3) RETURNING *",
      [req.user.id, title, body]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to save note." });
  }
});

// PATCH /api/notes/:id  { title?, body?, pinned? }
// Editing the text bumps updated_at; pinning alone does not.
router.patch("/:id", async (req, res) => {
  const { title, body, pinned } = req.body;
  const invalid = validate({ title, body });
  if (invalid) return res.status(400).json({ error: invalid });
  if (pinned !== undefined && typeof pinned !== "boolean") {
    return res.status(400).json({ error: "pinned must be true or false." });
  }
  const textChanged = title !== undefined || body !== undefined;
  try {
    const result = await pool.query(
      `UPDATE notes SET
         title      = COALESCE($1, title),
         body       = COALESCE($2, body),
         pinned     = COALESCE($3, pinned),
         updated_at = CASE WHEN $4 THEN now() ELSE updated_at END
       WHERE id = $5 AND user_id = $6
         AND (COALESCE($1, title) <> '' OR COALESCE($2, body) <> '')
       RETURNING *`,
      [title?.trim() ?? null, body?.trim() ?? null, pinned ?? null, textChanged, req.params.id, req.user.id]
    );
    if (result.rows.length === 0) {
      // Either the note doesn't exist, or the edit would leave it empty
      const exists = await pool.query("SELECT 1 FROM notes WHERE id = $1 AND user_id = $2", [req.params.id, req.user.id]);
      return exists.rows.length === 0
        ? res.status(404).json({ error: "Note not found." })
        : res.status(400).json({ error: "A note needs a title or some text." });
    }
    const note = result.rows[0];
    res.json(note);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to update note." });
  }
});

// DELETE /api/notes/:id
router.delete("/:id", async (req, res) => {
  try {
    const result = await pool.query(
      "DELETE FROM notes WHERE id = $1 AND user_id = $2 RETURNING id",
      [req.params.id, req.user.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: "Note not found." });
    res.json({ message: "Note deleted." });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to delete note." });
  }
});

module.exports = router;
