import { useState, useEffect, useLayoutEffect, useRef } from "react";
import axios from "axios";

// Checklist lines are stored as plain text: "☐ milk" or "☑ milk".
// "[ ] milk" and "[x] milk" typed by hand work too.
const CHECK_LINE = /^(☐|☑|\[ \]|\[x\])\s?(.*)$/i;
const isChecked = (mark) => mark === "☑" || mark.toLowerCase() === "[x]";

function formatEdited(iso) {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return `Edited ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  }
  const sameYear = d.getFullYear() === today.getFullYear();
  return `Edited ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })}`;
}

// Pinned notes first, then the most recently edited
function sortNotes(list) {
  return [...list].sort((a, b) =>
    a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : new Date(b.updated_at) - new Date(a.updated_at)
  );
}

function errorMessage(err, action) {
  if (err.offline) return `You're offline. Connect to the internet to ${action}.`;
  return err.response?.data?.error || `Couldn't ${action}. Please try again.`;
}

// Split a note body into runs of plain text and checklist items,
// keeping each item's line number so it can be toggled in place
function parseBody(body) {
  const parts = [];
  body.split("\n").forEach((line, index) => {
    const m = line.match(CHECK_LINE);
    if (m) {
      parts.push({ type: "check", index, checked: isChecked(m[1]), text: m[2] });
    } else if (parts.length && parts[parts.length - 1].type === "text") {
      parts[parts.length - 1].text += "\n" + line;
    } else {
      parts.push({ type: "text", text: line });
    }
  });
  return parts.filter((p) => p.type === "check" || p.text.trim());
}

function toggleLine(body, index) {
  const lines = body.split("\n");
  const m = lines[index].match(CHECK_LINE);
  if (m) lines[index] = `${isChecked(m[1]) ? "☐" : "☑"} ${m[2]}`;
  return lines.join("\n");
}

// A task made from a note: the note's title (or its first line) becomes the
// task title, and the rest of the text goes into the task's notes
function noteToTask(note) {
  const lines = note.body.split("\n");
  const clean = (line) => line.replace(CHECK_LINE, "$2").trim();
  if (note.title) return { title: note.title, notes: note.body || null };
  const first = lines.findIndex((l) => clean(l));
  const rest = lines.slice(first + 1).join("\n").trim();
  return { title: clean(lines[first]).slice(0, 200), notes: rest || null };
}

function NoteEditor({ initial, saving, onSave, onCancel }) {
  const [title, setTitle] = useState(initial?.title || "");
  const [body, setBody] = useState(initial?.body || "");
  const bodyRef = useRef(null);
  // Where to put the caret after the next body change; editing an existing
  // note starts with the caret at the end of its text
  const caretRef = useRef(initial ? (initial.body || "").length : null);
  const empty = !title.trim() && !body.trim();

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (caretRef.current === null || !el) return;
    el.focus();
    el.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [body]);

  const submit = (e) => {
    e.preventDefault();
    if (!empty) onSave({ title, body });
  };

  const placeCaret = (pos) => {
    caretRef.current = pos;
  };

  const addCheckbox = () => {
    const next = body && !body.endsWith("\n") ? `${body}\n☐ ` : `${body}☐ `;
    setBody(next);
    placeCaret(next.length);
  };

  // Enter on a checklist line starts a new item; Enter on an empty item ends the list
  const handleKeyDown = (e) => {
    if (e.key !== "Enter" || e.shiftKey) return;
    const el = e.target;
    const pos = el.selectionStart;
    if (pos !== el.selectionEnd) return;
    const lineStart = body.lastIndexOf("\n", pos - 1) + 1;
    const line = body.slice(lineStart, pos);
    const m = line.match(CHECK_LINE);
    if (!m) return;
    e.preventDefault();
    if (!m[2].trim() && body.slice(pos).split("\n")[0].trim() === "") {
      const next = body.slice(0, lineStart) + body.slice(pos);
      setBody(next);
      placeCaret(lineStart);
    } else {
      const next = `${body.slice(0, pos)}\n☐ ${body.slice(pos)}`;
      setBody(next);
      placeCaret(pos + 3);
    }
  };

  return (
    <form className="note-card note-editor" onSubmit={submit}>
      <input
        type="text"
        className="note-title-input"
        placeholder="Title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={200}
        dir="auto"
        autoFocus={!initial}
      />
      <textarea
        ref={bodyRef}
        className="note-body-input"
        placeholder="Write anything…"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={handleKeyDown}
        rows={6}
        dir="auto"
      />
      <div className="note-editor-footer">
        <button type="button" className="action-btn" onClick={addCheckbox} title="Add a checklist item">
          ☐ Checkbox
        </button>
        <div className="note-actions">
          <button type="button" className="action-btn" onClick={onCancel} disabled={saving}>Cancel</button>
          <button type="submit" className="action-btn primary" disabled={saving || empty}>
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </form>
  );
}

function NoteBody({ body, disabled, onToggle }) {
  return parseBody(body).map((part, i) =>
    part.type === "text" ? (
      <p key={i} className="note-body" dir="auto">{part.text.replace(/^\n+|\n+$/g, "")}</p>
    ) : (
      <label key={i} className={`note-check ${part.checked ? "checked" : ""}`} dir="auto" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={part.checked}
          disabled={disabled}
          onChange={() => onToggle(part.index)}
        />
        <span>{part.text}</span>
      </label>
    )
  );
}

function Notes({ api, offline, onMakeTask }) {
  const [notes, setNotes] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [madeTaskId, setMadeTaskId] = useState(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    axios.get(`${api}/notes`)
      .then((res) => setNotes(res.data))
      .catch((err) => setError(errorMessage(err, "load your notes")))
      .finally(() => setLoaded(true));
  }, [api]);

  // Hide the "Added to Tasks" confirmation after a few seconds
  useEffect(() => {
    if (madeTaskId === null) return;
    const t = setTimeout(() => setMadeTaskId(null), 4000);
    return () => clearTimeout(t);
  }, [madeTaskId]);

  const createNote = async (fields) => {
    setSaving(true);
    setError("");
    try {
      const res = await axios.post(`${api}/notes`, fields);
      setNotes((prev) => sortNotes([res.data, ...prev]));
      setAdding(false);
    } catch (err) {
      setError(errorMessage(err, "save the note"));
    } finally {
      setSaving(false);
    }
  };

  const updateNote = async (id, fields, action = "save the note") => {
    setSaving(true);
    setError("");
    try {
      const res = await axios.patch(`${api}/notes/${id}`, fields);
      setNotes((prev) => sortNotes(prev.map((n) => (n.id === id ? res.data : n))));
      setEditingId(null);
    } catch (err) {
      setError(errorMessage(err, action));
    } finally {
      setSaving(false);
    }
  };

  // Tick a checklist item right away, then save; undo the tick if saving fails
  const toggleItem = async (note, index) => {
    const body = toggleLine(note.body, index);
    setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, body } : n)));
    setError("");
    try {
      const res = await axios.patch(`${api}/notes/${note.id}`, { body });
      // Don't re-sort here, so the note doesn't jump away mid-checklist
      setNotes((prev) => prev.map((n) => (n.id === note.id ? res.data : n)));
    } catch (err) {
      setNotes((prev) => prev.map((n) => (n.id === note.id ? note : n)));
      setError(errorMessage(err, "update the checklist"));
    }
  };

  const deleteNote = async (id) => {
    setError("");
    try {
      await axios.delete(`${api}/notes/${id}`);
      setNotes((prev) => prev.filter((n) => n.id !== id));
    } catch (err) {
      setError(errorMessage(err, "delete the note"));
    } finally {
      setConfirmDeleteId(null);
    }
  };

  const makeTask = async (note) => {
    setError("");
    try {
      await onMakeTask(noteToTask(note));
      setMadeTaskId(note.id);
    } catch (err) {
      setError(errorMessage(err, "add the task"));
    }
  };

  const q = query.trim().toLowerCase();
  const shown = q
    ? notes.filter((n) => n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q))
    : notes;

  return (
    <div className="notes-section">
      {adding ? (
        <NoteEditor saving={saving} onSave={createNote} onCancel={() => setAdding(false)} />
      ) : (
        <button
          className="add-task-btn"
          onClick={() => { setAdding(true); setEditingId(null); }}
          disabled={offline}
        >
          {offline ? "Connect to the internet to add notes" : "+ New note"}
        </button>
      )}

      {notes.length > 0 && (
        <input
          type="search"
          className="notes-search"
          placeholder="Search notes"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          dir="auto"
        />
      )}

      {error && <p className="error">{error}</p>}

      {loaded && notes.length === 0 && !adding && (
        <p className="empty-state">No notes yet. Jot down ideas, lists, anything you don't want to forget.</p>
      )}

      {q && shown.length === 0 && (
        <p className="empty-state">No notes match “{query.trim()}”.</p>
      )}

      <ul className="notes-list">
        {shown.map((note) =>
          note.id === editingId ? (
            <li key={note.id}>
              <NoteEditor
                initial={note}
                saving={saving}
                onSave={(fields) => updateNote(note.id, fields)}
                onCancel={() => setEditingId(null)}
              />
            </li>
          ) : (
            <li key={note.id} className={`note-card ${note.pinned ? "pinned" : ""}`}>
              <div
                className={`note-content ${offline ? "" : "editable"}`}
                role="button"
                tabIndex={offline ? -1 : 0}
                onClick={() => { if (!offline) { setEditingId(note.id); setAdding(false); } }}
                onKeyDown={(e) => { if (!offline && e.key === "Enter" && e.target === e.currentTarget) setEditingId(note.id); }}
                title={offline ? undefined : "Edit"}
              >
                {note.title && <h3 className="note-title" dir="auto">{note.title}</h3>}
                {note.body && <NoteBody body={note.body} disabled={offline} onToggle={(i) => toggleItem(note, i)} />}
              </div>
              <div className="note-footer">
                <span className="note-meta">
                  {madeTaskId === note.id ? (
                    <span className="note-made-task">✓ Added to Tasks</span>
                  ) : (
                    <>
                      {note.pinned && <span className="note-pin-badge">Pinned · </span>}
                      {formatEdited(note.updated_at)}
                    </>
                  )}
                </span>
                {confirmDeleteId === note.id ? (
                  <div className="note-actions">
                    <span className="note-confirm-text">Delete this note?</span>
                    <button className="action-btn" onClick={() => setConfirmDeleteId(null)}>Keep</button>
                    <button className="action-btn danger" onClick={() => deleteNote(note.id)}>Delete</button>
                  </div>
                ) : (
                  <div className="note-actions">
                    <button className="action-btn" onClick={() => makeTask(note)} disabled={offline} title="Add this note to your tasks">
                      → Task
                    </button>
                    <button
                      className="action-btn"
                      onClick={() => updateNote(note.id, { pinned: !note.pinned }, note.pinned ? "unpin the note" : "pin the note")}
                      disabled={offline}
                    >
                      {note.pinned ? "Unpin" : "Pin"}
                    </button>
                    <button className="action-btn danger" onClick={() => setConfirmDeleteId(note.id)} disabled={offline}>
                      Delete
                    </button>
                  </div>
                )}
              </div>
            </li>
          )
        )}
      </ul>
    </div>
  );
}

export default Notes;
