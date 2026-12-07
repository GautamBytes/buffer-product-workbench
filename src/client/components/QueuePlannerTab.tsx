import React, { useMemo, useState } from "react";
import {
  CHANNEL_META,
  CHANNELS,
  WEEK_DAYS,
  type ApplyPreviewResult,
  type ChannelId,
  type QueuePost,
  type QueuePreview,
  type UndoBatchResult
} from "../../shared/types.js";
import {
  applyQueuePreview,
  createQueuePreview,
  grantReviewerApproval,
  undoAppliedBatch,
  updateQueuePost,
  type QueueStatePayload,
  type ReviewerAuthStatus
} from "../api.js";

interface Props {
  queueState: QueueStatePayload;
  activePreview: QueuePreview | null;
  reviewerAuth: ReviewerAuthStatus;
  onRequestSignIn: () => void;
  onSelectPreview: (preview: QueuePreview | null) => void;
  onRefreshState: () => Promise<void>;
}

function shortDay(date: string | null): string {
  if (!date) return "New";
  const found = WEEK_DAYS.find((d) => d.date === date);
  return found ? `${found.label} ${found.shortDate}` : date;
}

function conciseMoveReason(m: {
  action: "MOVE" | "ADD_TRIAL";
  fromDate: string | null;
  toDate: string;
  tag: string;
  channel: ChannelId;
  reason: string;
}): string {
  if (m.action === "ADD_TRIAL") {
    return `Comparable trial slot for tag '${m.tag}' within ${CHANNEL_META[m.channel].label} daily cap.`;
  }
  if (m.reason.includes("is blocked")) {
    return `${shortDay(m.fromDate)} blocked · fits '${m.tag}' rule & ${CHANNEL_META[m.channel].label} cap.`;
  }
  return m.reason;
}

export const QueuePlannerTab: React.FC<Props> = ({
  queueState,
  activePreview,
  reviewerAuth,
  onRequestSignIn,
  onSelectPreview,
  onRefreshState
}) => {
  const [blockedDates, setBlockedDates] = useState<string[]>(["2026-05-20"]);
  const [capOverrides, setCapOverrides] = useState<Record<ChannelId, number>>({
    linkedin: 2,
    instagram: 2,
    threads: 2
  });
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState<ApplyPreviewResult | null>(null);
  const [undoFeedback, setUndoFeedback] = useState<UndoBatchResult | null>(null);
  const [editingPost, setEditingPost] = useState<QueuePost | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("2026-05-20");
  const [editTime, setEditTime] = useState("");
  const [editPinned, setEditPinned] = useState(false);
  const [editActor, setEditActor] = useState("Sam (Teammate · Tab 2)");

  const postsByDay = useMemo(() => {
    const map = new Map<string, QueuePost[]>();
    for (const d of WEEK_DAYS) map.set(d.date, []);
    for (const p of queueState.posts) {
      const list = map.get(p.scheduledDate);
      if (list) list.push(p);
    }
    return map;
  }, [queueState.posts]);

  const movingPostIds = useMemo(
    () => new Set((activePreview?.moves ?? []).map((m) => m.postId)),
    [activePreview]
  );

  const latestUndoableBatch = queueState.appliedBatches.find((b) => !b.undoneAt) ?? null;

  const toggleBlockedDate = (date: string) => {
    setBlockedDates((prev) =>
      prev.includes(date) ? prev.filter((d) => d !== date) : [...prev, date].sort()
    );
  };

  const runPreview = async (
    dates = blockedDates,
    caps: Partial<Record<ChannelId, number>> = capOverrides
  ) => {
    setBusy(true);
    setApplyFeedback(null);
    setUndoFeedback(null);
    setConfirmed(false);
    try {
      const preview = await createQueuePreview({
        blockedDates: dates,
        dailyCapOverrides: caps,
        source: "ui"
      });
      onSelectPreview(preview);
      await onRefreshState();
    } finally {
      setBusy(false);
    }
  };

  const runPresetCleanBlock = async () => {
    const dates = ["2026-05-20"];
    const caps: Record<ChannelId, number> = { linkedin: 2, instagram: 2, threads: 2 };
    setBlockedDates(dates);
    setCapOverrides(caps);
    await runPreview(dates, caps);
  };

  const runPresetUnresolvable = async () => {
    const dates = ["2026-05-20", "2026-05-21"];
    const caps: Record<ChannelId, number> = { linkedin: 1, instagram: 2, threads: 2 };
    setBlockedDates(dates);
    setCapOverrides(caps);
    await runPreview(dates, caps);
  };

  const handleApply = async () => {
    if (!activePreview || !confirmed) return;
    setBusy(true);
    setUndoFeedback(null);
    try {
      const grantRes = await grantReviewerApproval({
        previewId: activePreview.previewId,
        expectedPreviewHash: activePreview.previewHash,
        expectedBaseQueueRevision: activePreview.baseQueueRevision,
        reviewerName: reviewerAuth.reviewerName ?? "Alex (Social Manager)"
      });
      if (!grantRes.ok || !grantRes.grant) {
        setApplyFeedback({
          ok: false,
          errorCode: grantRes.errorCode ?? "APPROVAL_REQUIRED",
          message: grantRes.message,
          newQueueRevision: null,
          batch: null,
          conflicts: grantRes.conflicts ?? []
        });
        await onRefreshState();
        if (grantRes.errorCode === "STALE_PREVIEW") {
          onSelectPreview({ ...activePreview, status: "STALE" });
        }
        return;
      }

      const result = await applyQueuePreview({
        previewId: activePreview.previewId,
        approvalId: grantRes.grant.approvalId
      });
      setApplyFeedback(result);
      await onRefreshState();
      if (result.ok) {
        onSelectPreview({ ...activePreview, status: "APPLIED" });
      } else if (result.errorCode === "STALE_PREVIEW") {
        onSelectPreview({ ...activePreview, status: "STALE" });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async () => {
    if (!latestUndoableBatch) return;
    setBusy(true);
    setApplyFeedback(null);
    try {
      const res = await undoAppliedBatch(latestUndoableBatch.batchId);
      setUndoFeedback(res);
      await onRefreshState();
    } finally {
      setBusy(false);
    }
  };

  const openEditModal = (post: QueuePost) => {
    setEditingPost(post);
    setEditTitle(post.title);
    setEditDate(post.scheduledDate);
    setEditTime(post.scheduledTime);
    setEditPinned(post.pinned);
  };

  const savePostEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPost) return;
    setBusy(true);
    try {
      await updateQueuePost({
        postId: editingPost.postId,
        title: editTitle,
        scheduledDate: editDate,
        scheduledTime: editTime,
        pinned: editPinned,
        updatedBy: editActor
      });
      setEditingPost(null);
      await onRefreshState();
    } finally {
      setBusy(false);
    }
  };

  const decisionHeadline = activePreview
    ? activePreview.moves.some((m) => m.action === "ADD_TRIAL")
      ? `${activePreview.moves.length} ${activePreview.moves.length === 1 ? "trial post proposed" : "trial posts proposed"}, ${activePreview.preservedPins.length} stay pinned`
      : `${activePreview.moves.length} ${activePreview.moves.length === 1 ? "post moves" : "posts move"}, ${activePreview.preservedPins.length} stay pinned`
    : "";

  const isPreviewPending = activePreview && activePreview.status === "PENDING";

  return (
    <>
      <div className="screen-head">
        <div>
          <h1 className="screen-title">Queue Planner</h1>
          <p className="screen-sub">
            Notes 2.0 launch week · Replan LinkedIn, Instagram, and Threads with tag rules, daily
            caps, and pinned anchors.
          </p>
        </div>
        <div className="controls-row">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={runPresetCleanBlock}
          >
            Block Wed May 20
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={runPresetUnresolvable}
          >
            Test Unresolvable Rules
          </button>
          <button
            type="button"
            className={isPreviewPending ? "btn btn-sm" : "btn btn-primary"}
            disabled={busy}
            onClick={() => runPreview()}
          >
            Preview Replan
          </button>
        </div>
      </div>

      <div className="card-subtle" style={{ padding: "10px 14px" }}>
        <div className="controls-row" style={{ justifyContent: "space-between" }}>
          <div className="controls-row">
            <span className="field-label">Blocked days:</span>
            {WEEK_DAYS.map((d) => {
              const isBlocked = blockedDates.includes(d.date);
              return (
                <button
                  key={d.date}
                  type="button"
                  className={`day-toggle ${isBlocked ? "blocked" : ""}`}
                  onClick={() => toggleBlockedDate(d.date)}
                >
                  {isBlocked ? "✕ " : ""}
                  {d.label} {d.shortDate}
                </button>
              );
            })}
          </div>
          <div className="controls-row">
            <span className="field-label">Daily caps:</span>
            {CHANNELS.map((ch) => (
              <label
                key={ch}
                style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}
              >
                <span>{CHANNEL_META[ch].shortLabel}</span>
                <select
                  aria-label={`${CHANNEL_META[ch].label} daily cap`}
                  className="input"
                  style={{ width: 56, padding: "3px 6px", fontSize: 12 }}
                  value={capOverrides[ch]}
                  onChange={(e) =>
                    setCapOverrides((prev) => ({ ...prev, [ch]: Number(e.target.value) }))
                  }
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n}/d
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
      </div>

      {applyFeedback && (
        <div
          className={`banner ${applyFeedback.ok ? "banner-green" : "banner-red"}`}
          role="status"
        >
          <div>
            <strong>
              {applyFeedback.ok
                ? "Schedule updated atomically"
                : `Apply rejected (${applyFeedback.errorCode})`}
            </strong>
            <div style={{ marginTop: 2, fontSize: 13 }}>{applyFeedback.message}</div>
            {applyFeedback.conflicts.length > 0 && (
              <ul style={{ margin: "6px 0 0 18px", padding: 0, fontSize: 12.5 }}>
                {applyFeedback.conflicts.map((c) => (
                  <li key={c.postId}>
                    <strong>{c.title}</strong>: {c.detail}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!applyFeedback.ok && applyFeedback.errorCode === "STALE_PREVIEW" && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => runPreview(activePreview?.blockedDates ?? blockedDates, capOverrides)}
            >
              Refresh Plan
            </button>
          )}
        </div>
      )}

      {undoFeedback && (
        <div
          className={`banner ${undoFeedback.partial ? "banner-amber" : "banner-green"}`}
          role="status"
        >
          <div>
            <strong>
              {undoFeedback.partial
                ? "Partial Undo — conflicting slots preserved"
                : "Undo complete"}
            </strong>
            <div style={{ marginTop: 2, fontSize: 13 }}>{undoFeedback.message}</div>
            {undoFeedback.conflicts.length > 0 && (
              <ul style={{ margin: "6px 0 0 18px", padding: 0, fontSize: 12.5 }}>
                {undoFeedback.conflicts.map((c) => (
                  <li key={c.postId}>
                    <strong>{c.title}</strong>: {c.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {latestUndoableBatch && (
        <div className="banner">
          <div style={{ fontSize: 13 }}>
            <strong>Last apply saved</strong> ({latestUndoableBatch.movesCount} changes at queue rev
            #{latestUndoableBatch.appliedQueueRevision}). Undo restores only safe, unoccupied slots.
          </div>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={handleUndo}>
            Undo Last Apply
          </button>
        </div>
      )}

      {editingPost && (
        <div className="card" style={{ borderColor: "var(--text)" }}>
          <form onSubmit={savePostEdit}>
            <div className="card-header">
              <div>
                <h2 className="card-title">
                  Edit {CHANNEL_META[editingPost.channel].label} post
                </h2>
                <p className="card-sub">
                  Saving increments the queue revision in SQLite and invalidates any stale preview.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => setEditingPost(null)}
              >
                Cancel
              </button>
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "2fr 1fr 1fr 1fr auto",
                gap: 10,
                alignItems: "end"
              }}
            >
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="edit-post-title">
                  Title
                </label>
                <input
                  id="edit-post-title"
                  className="input"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                />
              </div>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="edit-post-date">
                  Date
                </label>
                <select
                  id="edit-post-date"
                  className="input"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                >
                  {WEEK_DAYS.map((d) => (
                    <option key={d.date} value={d.date}>
                      {d.label} {d.shortDate}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="edit-post-time">
                  Time (UTC)
                </label>
                <input
                  id="edit-post-time"
                  className="input"
                  value={editTime}
                  onChange={(e) => setEditTime(e.target.value)}
                />
              </div>
              <div className="field-group" style={{ marginBottom: 0 }}>
                <label className="field-label" htmlFor="edit-post-actor">
                  Edited by
                </label>
                <input
                  id="edit-post-actor"
                  className="input"
                  value={editActor}
                  onChange={(e) => setEditActor(e.target.value)}
                />
              </div>
              <div className="controls-row">
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={editPinned}
                    onChange={(e) => setEditPinned(e.target.checked)}
                  />
                  Pinned
                </label>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                  Save Edit
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <div className={activePreview ? "planner-split" : ""}>
        {/* Left: Week Schedule Calendar */}
        <div className="card">
          <div className="card-header" style={{ marginBottom: 10 }}>
            <div>
              <h2 className="card-title">Week of May 18 – 22, 2026</h2>
              <p className="card-sub">
                Pinned launch posts have a dark left border · Click Edit on any post to test
                cross-tab edits or occupied-slot Undo.
              </p>
            </div>
          </div>

          <div className="week-grid">
            {WEEK_DAYS.map((day) => {
              const items = postsByDay.get(day.date) ?? [];
              const isBlocked = blockedDates.includes(day.date);
              return (
                <div key={day.date} className={`day-col ${isBlocked ? "blocked-col" : ""}`}>
                  <div className="day-col-head">
                    <span>
                      {day.label} {day.shortDate.replace("May ", "")}
                    </span>
                    {isBlocked ? (
                      <span className="pill pill-red" style={{ padding: "1px 6px", fontSize: 10.5 }}>
                        Blocked
                      </span>
                    ) : (
                      <span style={{ color: "var(--muted)", fontWeight: 500 }}>{items.length}</span>
                    )}
                  </div>
                  {items.length === 0 ? (
                    <div style={{ fontSize: 11.5, color: "var(--muted)", padding: "6px 2px" }}>
                      No posts
                    </div>
                  ) : (
                    items.map((post) => {
                      const meta = CHANNEL_META[post.channel];
                      const isMoving = movingPostIds.has(post.postId);
                      return (
                        <div
                          key={post.postId}
                          className={`post-tile ${post.pinned ? "pinned-tile" : ""} ${
                            isMoving ? "moving-tile" : ""
                          }`}
                        >
                          <div className="post-tile-top">
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                              <span className="ch-dot" style={{ background: meta.color }}>
                                {meta.shortLabel}
                              </span>
                              <span style={{ fontSize: 11.5, fontWeight: 600 }}>
                                {post.scheduledTime}
                              </span>
                            </div>
                            {post.pinned && (
                              <span
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 600,
                                  color: "var(--text-secondary)"
                                }}
                              >
                                Pinned
                              </span>
                            )}
                          </div>
                          <div className="post-tile-title">{post.title}</div>
                          <div className="post-tile-meta">
                            <span>{post.tag}</span>
                            <button
                              type="button"
                              className="btn btn-quiet btn-sm"
                              style={{ padding: "1px 6px", fontSize: 11 }}
                              onClick={() => openEditModal(post)}
                            >
                              Edit
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Replan Decision Panel */}
        {activePreview && (
          <div className="card">
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
              <div>
                <h2 className="decision-headline">{decisionHeadline}</h2>
                <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
                  {activePreview.unresolved.length > 0
                    ? `${activePreview.unresolved.length} post(s) could not fit without breaking rules.`
                    : "All proposed moves respect tag rules and daily caps."}
                </div>
              </div>
              <span
                className={`pill ${
                  activePreview.status === "APPLIED"
                    ? "pill-green"
                    : activePreview.status === "STALE"
                      ? "pill-red"
                      : "pill-amber"
                }`}
              >
                {activePreview.status === "PENDING"
                  ? "Ready to review"
                  : activePreview.status === "APPLIED"
                    ? "Applied"
                    : activePreview.status === "STALE"
                      ? "Stale"
                      : "Undone"}
              </span>
            </div>

            {activePreview.moves.length > 0 && (
              <div className="move-list">
                {activePreview.moves.map((m) => (
                  <div key={m.postId} className="move-row">
                    <div className="move-row-top">
                      <strong style={{ color: "var(--text)" }}>{m.title}</strong>
                      <span style={{ fontSize: 11.5, color: "var(--muted)", flexShrink: 0 }}>
                        {CHANNEL_META[m.channel].label}
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5, fontWeight: 500 }}>
                      {m.action === "ADD_TRIAL" ? (
                        <>
                          New trial → <strong>{shortDay(m.toDate)} {m.toTime}</strong>
                        </>
                      ) : (
                        <>
                          {shortDay(m.fromDate)} {m.fromTime} →{" "}
                          <strong>
                            {shortDay(m.toDate)} {m.toTime}
                          </strong>
                        </>
                      )}
                    </div>
                    <div className="move-reason">{conciseMoveReason(m)}</div>
                  </div>
                ))}
              </div>
            )}

            {activePreview.unresolved.length > 0 && (
              <div className="banner banner-red" style={{ marginBottom: 12, padding: "10px 12px" }}>
                <div>
                  <strong style={{ fontSize: 13 }}>
                    Unresolved ({activePreview.unresolved.length}) — left unchanged
                  </strong>
                  <ul style={{ margin: "5px 0 0 16px", padding: 0, fontSize: 12 }}>
                    {activePreview.unresolved.map((u) => (
                      <li key={u.postId} style={{ marginBottom: 3 }}>
                        <strong>{u.title}</strong> ({CHANNEL_META[u.channel].shortLabel}): {u.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 12 }}>
              <strong>Pinned fixed ({activePreview.preservedPins.length}):</strong>{" "}
              {activePreview.preservedPins
                .map((p) => `${CHANNEL_META[p.channel].label} ${shortDay(p.scheduledDate)}`)
                .join(" · ")}
            </div>

            {activePreview.status === "PENDING" && activePreview.moves.length > 0 && (
              <div
                style={{
                  borderTop: "1px solid var(--border)",
                  paddingTop: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10
                }}
              >
                {reviewerAuth.authenticated ? (
                  <>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 13,
                        fontWeight: 500,
                        cursor: "pointer"
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      Confirm these {activePreview.moves.length} schedule change(s)
                    </label>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!confirmed || busy}
                      onClick={handleApply}
                    >
                      Confirm &amp; Apply Plan
                    </button>
                  </>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      flexWrap: "wrap"
                    }}
                  >
                    <span style={{ fontSize: 12.5, color: "var(--amber-text)", fontWeight: 500 }}>
                      {reviewerAuth.signInConfigured
                        ? "Preview-only mode — sign in as reviewer to apply."
                        : "Preview-only mode (passcode unset on server)."}
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={onRequestSignIn}
                    >
                      Reviewer Sign-In
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <details>
        <summary>
          <span className="summary-left">
            Preview diagnostics, tag rules &amp; MCP handoff
          </span>
          <span className="mono" style={{ color: "var(--muted)" }}>
            Queue rev #{queueState.queueRevision}
            {activePreview
              ? ` · ${activePreview.previewId} · hash ${activePreview.previewHash}`
              : ""}
          </span>
        </summary>
        <div className="details-body">
          {activePreview && (
            <div style={{ marginBottom: 12, fontSize: 12.5, color: "var(--text-secondary)" }}>
              <strong>Active preview:</strong>{" "}
              <code className="mono">{activePreview.previewId}</code> · Source:{" "}
              <code className="mono">{activePreview.source}</code> · Base rev:{" "}
              <code className="mono">#{activePreview.baseQueueRevision}</code> · Hash:{" "}
              <code className="mono">{activePreview.previewHash}</code>
            </div>
          )}
          <table className="data-table">
            <thead>
              <tr>
                <th>Tag</th>
                <th>Allowed Days</th>
                <th>Preferred Times</th>
                <th>Rule</th>
              </tr>
            </thead>
            <tbody>
              {queueState.tagRules.map((tr) => (
                <tr key={tr.tag}>
                  <td>
                    <span className="pill">{tr.tag}</span>
                  </td>
                  <td>{tr.allowedDays.map(shortDay).join(", ")}</td>
                  <td className="mono">{tr.preferredTimes.join(", ")}</td>
                  <td>{tr.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ margin: "10px 0 0", fontSize: 12, color: "var(--muted)" }}>
            <strong>Local MCP handoff:</strong> The stdio MCP server exposes only{" "}
            <code className="mono">list_queue_state</code> and{" "}
            <code className="mono">preview_queue_replan</code>, returning{" "}
            <code className="mono">/?previewId=...</code> for human review. MCP has no Apply tool
            and no access to reviewer credentials or HMAC approval grants.
          </p>
        </div>
      </details>
    </>
  );
};
