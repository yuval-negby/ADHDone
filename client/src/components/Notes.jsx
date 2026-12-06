import { useState, useEffect } from "react";
import axios from "axios";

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

function NoteEditor({ initial, saving, onSave, onCancel }) {
  const [title, setTitle] = useState(initial?.title || "");
  const [body, setBody] = useState(initial?.body || "");
  const empty = !title.trim() && !body.trim();

  const submit = (e) => {
    e.preventDefault();
    if (!empty) onSave({ title, body });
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
        className="note-body-input"
        placeholder="Write anything…"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={6}
        dir="auto"
        autoFocus={!!initial}
      />
      <div className="note-actions">
        <button type="button" className="action-btn" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="action-btn primary" disabled={saving || empty}>
          {saving ? "Saving..." : "Save"}
        </button>
      </div>
    </form>
  );
}

function Notes({ api, offline }) {
  const [notes, setNotes] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    axios.get(`${api}/notes`)
      .then((res) => setNotes(res.data))
      .catch((err) => setError(errorMessage(err, "load your notes")))
      .finally(() => setLoaded(true));
  }, [api]);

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

      {error && <p className="error">{error}</p>}

      {loaded && notes.length === 0 && !adding && (
        <p className="empty-state">No notes yet. Jot down ideas, lists, anything you don't want to forget.</p>
      )}

      <ul className="notes-list">
        {notes.map((note) =>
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
              <button
                className="note-content"
                onClick={() => { if (!offline) { setEditingId(note.id); setAdding(false); } }}
                title={offline ? undefined : "Edit"}
              >
                {note.title && <h3 className="note-title" dir="auto">{note.title}</h3>}
                {note.body && <p className="note-body" dir="auto">{note.body}</p>}
              </button>
              <div className="note-footer">
                <span className="note-meta">
                  {note.pinned && <span className="note-pin-badge">Pinned · </span>}
                  {formatEdited(note.updated_at)}
                </span>
                {confirmDeleteId === note.id ? (
                  <div className="note-actions">
                    <span className="note-confirm-text">Delete this note?</span>
                    <button className="action-btn" onClick={() => setConfirmDeleteId(null)}>Keep</button>
                    <button className="action-btn danger" onClick={() => deleteNote(note.id)}>Delete</button>
                  </div>
                ) : (
                  <div className="note-actions">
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
