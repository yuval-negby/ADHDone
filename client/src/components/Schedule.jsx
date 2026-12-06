import { useState } from "react";

function timeToMin(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function minToTime(mins) {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function fmtDuration(mins) {
  if (mins < 60) return `${mins}min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}min` : `${h}h`;
}

function formatTime(timeStr) {
  if (!timeStr) return "";
  const [h, m] = timeStr.split(":");
  const hour = parseInt(h);
  const ampm = hour >= 12 ? "PM" : "AM";
  return `${hour % 12 || 12}:${m} ${ampm}`;
}

// Bell for a block's reminder; struck through when muted
function BellIcon({ muted }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      {muted && <path d="M3 3l18 18" />}
    </svg>
  );
}

function Schedule({ schedule, onBlocksChange, onAiAdjust, adjusting, planDate }) {
  const [editingIndex, setEditingIndex] = useState(null);
  const [editDraft, setEditDraft] = useState({});
  const [adjustInstruction, setAdjustInstruction] = useState("");
  const [showAddAt, setShowAddAt] = useState(null); // index to insert after
  const [newBlock, setNewBlock] = useState({ title: "", start_time: "", end_time: "", type: "flexible" });
  const [deleteDialog, setDeleteDialog] = useState(null); // { index, block, prev, next, prevFlex, nextFlex, gapMins }
  const [overlapDialog, setOverlapDialog] = useState(null); // { afterIndex, newBlock, overlaps }

  const canEdit = !!onBlocksChange;

  // Sort blocks by start_time before rendering so AI order errors don't show
  const sorted = [...schedule].sort((a, b) => (a.start_time > b.start_time ? 1 : -1));

  // ── Done toggle ──
  function toggleDone(i) {
    const updated = sorted.map((b, idx) =>
      idx === i ? { ...b, done: !b.done } : b
    );
    onBlocksChange(updated);
  }

  // ── Reminder on/off for one block ──
  function toggleNotify(i) {
    const updated = sorted.map((b, idx) =>
      idx === i ? { ...b, notify: b.notify === false } : b
    );
    onBlocksChange(updated);
  }

  // ── Delete block ──
  function openDeleteDialog(i) {
    const block = sorted[i];
    const gapMins = timeToMin(block.end_time) - timeToMin(block.start_time);
    const prev = i > 0 ? sorted[i - 1] : null;
    const next = i < sorted.length - 1 ? sorted[i + 1] : null;
    const prevFlex = prev && (prev.type === "flexible" || prev.type === "break");
    const nextFlex = next && (next.type === "flexible" || next.type === "break");
    setDeleteDialog({ index: i, block, prev, next, prevFlex, nextFlex, gapMins });
  }

  function confirmDelete(option) {
    const { index: i, block, prevFlex, nextFlex, gapMins } = deleteDialog;
    setDeleteDialog(null);

    if (option === "empty") {
      onBlocksChange(sorted.filter((_, idx) => idx !== i));
      return;
    }

    if (option === "break") {
      const withBreak = sorted.map((b, idx) =>
        idx === i ? { title: "Break", start_time: block.start_time, end_time: block.end_time, type: "break", tip: "", done: false } : b
      );
      onBlocksChange(withBreak);
      return;
    }

    if (option === "fill") {
      const blocks = sorted.filter((_, idx) => idx !== i);
      // After removing index i: prev is at i-1, next is now at i
      const prevIdxNew = i - 1;
      const nextIdxNew = i; // was i+1, shifted left

      if (prevFlex && nextFlex) {
        const half = Math.round(gapMins / 2);
        blocks[prevIdxNew] = { ...blocks[prevIdxNew], end_time: minToTime(timeToMin(blocks[prevIdxNew].end_time) + half) };
        blocks[nextIdxNew] = { ...blocks[nextIdxNew], start_time: minToTime(timeToMin(blocks[nextIdxNew].start_time) - (gapMins - half)) };
      } else if (prevFlex) {
        blocks[prevIdxNew] = { ...blocks[prevIdxNew], end_time: minToTime(timeToMin(blocks[prevIdxNew].end_time) + gapMins) };
      } else if (nextFlex) {
        blocks[nextIdxNew] = { ...blocks[nextIdxNew], start_time: minToTime(timeToMin(blocks[nextIdxNew].start_time) - gapMins) };
      } else {
        // Both neighbors fixed — insert break
        blocks.splice(nextIdxNew, 0, { title: "Break", start_time: block.start_time, end_time: block.end_time, type: "break", tip: "", done: false });
      }
      onBlocksChange(blocks);
    }
  }

  function fillPreviewText() {
    if (!deleteDialog) return "";
    const { prev, next, prevFlex, nextFlex, gapMins } = deleteDialog;
    if (!prevFlex && !nextFlex) return "Both neighbors are fixed — a break will be placed instead.";
    const half = Math.round(gapMins / 2);
    if (prevFlex && nextFlex)
      return `"${prev.title}" +${fmtDuration(half)}, "${next.title}" +${fmtDuration(gapMins - half)}`;
    if (prevFlex) return `"${prev.title}" +${fmtDuration(gapMins)}`;
    return `"${next.title}" +${fmtDuration(gapMins)}`;
  }

  // ── Start inline edit ──
  function startEdit(i) {
    setEditingIndex(i);
    setEditDraft({ ...sorted[i] });
  }

  function saveEdit() {
    const updated = sorted.map((b, idx) =>
      idx === editingIndex ? { ...b, ...editDraft } : b
    );
    onBlocksChange(updated);
    setEditingIndex(null);
  }

  // ── Add block ──
  function confirmAdd(afterIndex) {
    const block = { ...newBlock, tip: "", done: false };

    if (block.start_time && block.end_time) {
      const overlaps = findOverlaps(sorted, block);
      if (overlaps.length > 0) {
        setOverlapDialog({ afterIndex, newBlock: block, overlaps });
        return;
      }
    }

    applyAdd(afterIndex, block, sorted);
  }

  function findOverlaps(blocks, block) {
    const nStart = timeToMin(block.start_time);
    const nEnd = timeToMin(block.end_time);
    return blocks.reduce((acc, b, idx) => {
      if (!b.start_time || !b.end_time) return acc;
      const bStart = timeToMin(b.start_time);
      const bEnd = timeToMin(b.end_time);
      if (bStart < nEnd && bEnd > nStart) {
        const overlapMins = Math.min(bEnd, nEnd) - Math.max(bStart, nStart);
        const fullyContained = bStart >= nStart && bEnd <= nEnd;
        acc.push({ idx, block: b, overlapMins, fullyContained });
      }
      return acc;
    }, []);
  }

  function applyAdd(afterIndex, block, base) {
    const updated = [
      ...base.slice(0, afterIndex + 1),
      block,
      ...base.slice(afterIndex + 1),
    ];
    onBlocksChange(updated);
    setShowAddAt(null);
    setNewBlock({ title: "", start_time: "", end_time: "", type: "flexible" });
  }

  function confirmOverlapAdd() {
    const { afterIndex, newBlock: block, overlaps } = overlapDialog;
    const nStart = timeToMin(block.start_time);
    const nEnd = timeToMin(block.end_time);

    const trimmed = sorted
      .map((b, idx) => {
        const hit = overlaps.find((o) => o.idx === idx);
        if (!hit) return b;
        if (hit.fullyContained) return null; // remove entirely
        const bStart = timeToMin(b.start_time);
        const bEnd = timeToMin(b.end_time);
        if (bEnd > nStart && bStart < nStart) return { ...b, end_time: minToTime(nStart) };
        if (bStart < nEnd && bEnd > nEnd) return { ...b, start_time: minToTime(nEnd) };
        return b;
      })
      .filter(Boolean);

    setOverlapDialog(null);
    applyAdd(afterIndex, block, trimmed);
  }

  // ── AI adjust submit ──
  function handleAdjust(e) {
    e.preventDefault();
    if (!adjustInstruction.trim()) return;
    onAiAdjust(adjustInstruction);
    setAdjustInstruction("");
  }

  return (
    <div className="schedule">
      <h2>
        {planDate
          ? `Plan for ${new Date(planDate + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}`
          : "Your plan"}
      </h2>
      <p className="schedule-total">{schedule.length} blocks</p>

      <div className="timeline">
        {sorted.map((block, i) => (
          <div key={i}>
            {/* Block */}
            <div className={`timeline-block ${block.type} ${block.done ? "done" : ""}`}>
              <div className="timeline-time">
                <span>{formatTime(block.start_time)}</span>
                <span className="timeline-end">{formatTime(block.end_time)}</span>
              </div>
              <div className="timeline-bar" />

              {editingIndex === i ? (
                // ── Inline edit mode ──
                <div className="timeline-edit">
                  <input
                    value={editDraft.title}
                    onChange={(e) => setEditDraft({ ...editDraft, title: e.target.value })}
                    placeholder="Title"
                  />
                  <div className="timeline-edit-times">
                    <input
                      type="time"
                      value={editDraft.start_time}
                      onChange={(e) => setEditDraft({ ...editDraft, start_time: e.target.value })}
                    />
                    <span>→</span>
                    <input
                      type="time"
                      value={editDraft.end_time}
                      onChange={(e) => setEditDraft({ ...editDraft, end_time: e.target.value })}
                    />
                  </div>
                  <select
                    value={editDraft.type}
                    onChange={(e) => setEditDraft({ ...editDraft, type: e.target.value })}
                  >
                    <option value="fixed">Fixed</option>
                    <option value="flexible">Flexible</option>
                    <option value="break">Break</option>
                  </select>
                  <div className="timeline-edit-actions">
                    <button className="action-btn primary" onClick={saveEdit}>Save</button>
                    <button className="action-btn" onClick={() => setEditingIndex(null)}>Cancel</button>
                  </div>
                </div>
              ) : (
                // ── View mode ──
                <div className="timeline-content">
                  <div className="timeline-content-row">
                    <span className="timeline-title">{block.title}</span>
                    {canEdit && (
                      <div className="timeline-block-actions">
                        <button
                          className={`done-toggle ${block.done ? "is-done" : ""}`}
                          onClick={() => toggleDone(i)}
                          title={block.done ? "Mark undone" : "Mark done"}
                        >
                          {block.done ? "✓" : "○"}
                        </button>
                        {block.type !== "break" && (
                          <button
                            className={`block-action-btn bell ${block.notify === false ? "muted" : ""}`}
                            onClick={() => toggleNotify(i)}
                            title={block.notify === false ? "Reminder off — tap to turn on" : "Reminder on — tap to mute"}
                            aria-pressed={block.notify !== false}
                          >
                            <BellIcon muted={block.notify === false} />
                          </button>
                        )}
                        <button className="block-action-btn" onClick={() => startEdit(i)} title="Edit">✎</button>
                        <button className="block-action-btn danger" onClick={() => openDeleteDialog(i)} title="Delete">✕</button>
                      </div>
                    )}
                  </div>
                  {block.tip && <span className="timeline-tip">{block.tip}</span>}
                </div>
              )}
            </div>

            {/* Add block button between items */}
            {canEdit && (
              <div className="add-block-row">
                {showAddAt === i ? (
                  <div className="add-block-form">
                    <input
                      placeholder="Task title"
                      value={newBlock.title}
                      onChange={(e) => setNewBlock({ ...newBlock, title: e.target.value })}
                      autoFocus
                    />
                    <div className="timeline-edit-times">
                      <input
                        type="time"
                        value={newBlock.start_time}
                        onChange={(e) => setNewBlock({ ...newBlock, start_time: e.target.value })}
                      />
                      <span>→</span>
                      <input
                        type="time"
                        value={newBlock.end_time}
                        onChange={(e) => setNewBlock({ ...newBlock, end_time: e.target.value })}
                      />
                    </div>
                    <select
                      value={newBlock.type}
                      onChange={(e) => setNewBlock({ ...newBlock, type: e.target.value })}
                    >
                      <option value="flexible">Flexible</option>
                      <option value="fixed">Fixed</option>
                      <option value="break">Break</option>
                    </select>
                    <div className="timeline-edit-actions">
                      <button
                        className="action-btn primary"
                        onClick={() => confirmAdd(i)}
                        disabled={!newBlock.title.trim()}
                      >
                        Add
                      </button>
                      <button className="action-btn" onClick={() => setShowAddAt(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <button className="add-block-btn" onClick={() => setShowAddAt(i)}>+</button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Delete dialog */}
      {deleteDialog && (
        <div className="delete-dialog-overlay" onClick={() => setDeleteDialog(null)}>
          <div className="delete-dialog" onClick={(e) => e.stopPropagation()}>
            <p className="delete-dialog-title">Remove <strong>"{deleteDialog.block.title}"</strong>?</p>
            <div className="delete-dialog-options">
              <button className="delete-option" onClick={() => confirmDelete("empty")}>
                <span className="delete-option-label">Leave empty</span>
                <span className="delete-option-desc">Remove the block and leave the time slot blank</span>
              </button>
              <button className="delete-option" onClick={() => confirmDelete("break")}>
                <span className="delete-option-label">Place a break</span>
                <span className="delete-option-desc">Replace with a break in the same time slot</span>
              </button>
              <button className="delete-option" onClick={() => confirmDelete("fill")}>
                <span className="delete-option-label">Fill the gap</span>
                <span className="delete-option-desc">{fillPreviewText()}</span>
              </button>
            </div>
            <button className="delete-dialog-cancel" onClick={() => setDeleteDialog(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* Overlap dialog */}
      {overlapDialog && (
        <div className="delete-dialog-overlay" onClick={() => setOverlapDialog(null)}>
          <div className="delete-dialog" onClick={(e) => e.stopPropagation()}>
            <p className="delete-dialog-title">This block overlaps existing tasks</p>
            <div className="overlap-list">
              {overlapDialog.overlaps.map((o, i) => (
                <div key={i} className="overlap-item">
                  <span className="overlap-name">"{o.block.title}"</span>
                  <span className="overlap-detail">
                    {o.fullyContained
                      ? "will be removed (fully inside new block)"
                      : `overlaps by ${fmtDuration(o.overlapMins)}`}
                  </span>
                </div>
              ))}
            </div>
            <div className="delete-dialog-options" style={{ marginTop: 16 }}>
              <button className="delete-option" onClick={confirmOverlapAdd}>
                <span className="delete-option-label">Adjust & Add</span>
                <span className="delete-option-desc">Trim overlapping tasks to make room</span>
              </button>
              <button className="delete-option" onClick={() => setOverlapDialog(null)}>
                <span className="delete-option-label">Go back</span>
                <span className="delete-option-desc">Cancel and fix the times manually</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AI adjustment */}
      {onAiAdjust && (
        <form className="adjust-form" onSubmit={handleAdjust}>
          <p className="adjust-label">Ask AI to adjust this schedule</p>
          <div className="adjust-row">
            <input
              type="text"
              placeholder="e.g. 'add more time to the gym', 'longer break after lunch', 'include drive time for the dentist'"
              value={adjustInstruction}
              onChange={(e) => setAdjustInstruction(e.target.value)}
              disabled={adjusting}
            />
            <button type="submit" className="action-btn primary" disabled={adjusting || !adjustInstruction.trim()}>
              {adjusting ? "Adjusting..." : "Adjust"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default Schedule;
