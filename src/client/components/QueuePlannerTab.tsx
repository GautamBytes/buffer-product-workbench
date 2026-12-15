import "./queue.css";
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
  const [blockedDates, setBlockedDates] = useState<string[]>(activePreview?.blockedDates ?? []);
  const [capOverrides, setCapOverrides] = useState<Record<ChannelId, number>>({
    linkedin: 2,
    instagram: 2,
    threads: 2,
    ...activePreview?.dailyCapOverrides
  });
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const clearPreview = () => {
    onSelectPreview(null);
    setConfirmed(false);
    setApplyFeedback(null);
    setUndoFeedback(null);
    setError("");
  };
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
    clearPreview();
    setBlockedDates((prev) =>
      prev.includes(date) ? prev.filter((d) => d !== date) : [...prev, date].sort()
    );
  };

  const runPreview = async (
    dates = blockedDates,
    caps: Partial<Record<ChannelId, number>> = capOverrides
  ) => {
    setBusy(true);
    setError("");
    clearPreview();
    try {
      const preview = await createQueuePreview({
        blockedDates: dates,
        dailyCapOverrides: caps,
        source: "ui"
      });
      onSelectPreview(preview);
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the queue.");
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
    setError("");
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the queue.");
    } finally {
      setBusy(false);
    }
  };

  const handleUndo = async () => {
    if (!latestUndoableBatch) return;
    setBusy(true);
    setError("");
    setApplyFeedback(null);
    try {
      const res = await undoAppliedBatch(latestUndoableBatch.batchId);
      if (res.ok) {
        onSelectPreview(null);
        setBlockedDates([]);
      }
      setConfirmed(false);
      setUndoFeedback(res);
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the queue.");
    } finally {
      setBusy(false);
    }
  };

  const openEditModal = (post: QueuePost) => {
    setEditingPost(post);
    window.scrollTo(0, 0);
    setEditTitle(post.title);
    setEditDate(post.scheduledDate);
    setEditTime(post.scheduledTime);
    setEditPinned(post.pinned);
  };

  const savePostEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPost) return;
    setBusy(true);
    setError("");
    try {
      await updateQueuePost({
        postId: editingPost.postId,
        title: editTitle,
        scheduledDate: editDate,
        scheduledTime: editTime,
        pinned: editPinned,
        updatedBy: editActor
      });
      setConfirmed(false);
      setEditingPost(null);
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the queue.");
    } finally {
      setBusy(false);
    }
  };

  const stale =
    !!activePreview &&
    (activePreview.status === "STALE" ||
      (activePreview.status === "PENDING" && activePreview.baseQueueRevision !== queueState.queueRevision));
  const pending = activePreview?.status === "PENDING" && !stale;
  const trial = activePreview?.source === "experiment";
  const pins = queueState.posts.filter((post) => post.pinned);
  const nextEdit = queueState.posts.find((post) => movingPostIds.has(post.postId)) ?? queueState.posts[0];
  const count = activePreview?.moves.length ?? 0;
  const constraints = activePreview?.unresolved ?? [];
  const applied = activePreview?.status === "APPLIED";
  const past = applied || activePreview?.status === "UNDONE";
  const subtitle = stale
    ? "The queue changed since this preview. Review the new schedule before applying."
    : constraints.length
      ? "Unresolved posts stay where they are. Only listed changes will apply."
      : trial
        ? "New posts use matching formats in morning and afternoon slots."
        : "Posts keep their channel, tag rules and daily limits.";
  const summary = trial ? count + " trial posts" : count + (count === 1 ? " post" : " posts");
  return (
    <section className="qp">
      <div className="screen-head">
        <div>
          <h1 className="screen-title">Queue planner</h1>
          <p className="screen-sub">Notes 2.0 launch week · May 18–22, 2026 · UTC</p>
        </div>
        <div className="controls-row">
          {latestUndoableBatch && (
            <button className="btn" disabled={busy} onClick={handleUndo}>
              Undo last plan
            </button>
          )}
          <button className="btn" disabled={busy} onClick={runPresetUnresolvable}>
            Test tight limits
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={runPresetCleanBlock}>
            Block Wednesday
          </button>
        </div>
      </div>
      <details className="qp-options">
        <summary>
          <span className="summary-left">Schedule settings</span>
          <span>
            {blockedDates.length
              ? blockedDates.map(shortDay).join(", ") + " blocked for unpinned posts"
              : "No blocked days"}
          </span>
        </summary>
        <div className="details-body controls-row">
          {WEEK_DAYS.map((day) => (
            <button
              key={day.date}
              disabled={busy}
              className="btn btn-sm"
              aria-pressed={blockedDates.includes(day.date)}
              onClick={() => toggleBlockedDate(day.date)}
            >
              {blockedDates.includes(day.date) ? "× " : ""}
              {shortDay(day.date)}
            </button>
          ))}
          <span>Daily caps</span>
          {CHANNELS.map((channel) => (
            <label key={channel}>
              {CHANNEL_META[channel].shortLabel}
              <select
                disabled={busy}
                aria-label={CHANNEL_META[channel].label + " daily cap"}
                value={capOverrides[channel]}
                onChange={(e) => {
                  clearPreview();
                  setCapOverrides((prev) => ({ ...prev, [channel]: Number(e.target.value) }));
                }}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          ))}
          <button className="btn btn-primary" disabled={busy} onClick={() => runPreview()}>
            Preview settings
          </button>
        </div>
      </details>
      {error && (
        <div role="alert" className="banner banner-red">
          {error}
        </div>
      )}
      {applyFeedback && (
        <div className={`banner ${applyFeedback.ok ? "banner-green" : "banner-red"}`} role="status">
          <div>
            <strong>
              {applyFeedback.ok ? "Schedule updated" : `Apply rejected (${applyFeedback.errorCode})`}
            </strong>
            <div style={{ marginTop: 2, fontSize: 13 }}>
              {applyFeedback.ok ? "Your approved changes are now in the queue." : applyFeedback.message}
            </div>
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
        </div>
      )}

      {undoFeedback && (
        <div className={`banner ${undoFeedback.partial ? "banner-amber" : "banner-green"}`} role="status">
          <div>
            <strong>{undoFeedback.partial ? "Some changes kept to avoid conflicts" : "Undo complete"}</strong>
            <div style={{ marginTop: 2, fontSize: 13 }}>
              {undoFeedback.ok
                ? "Restored " +
                  undoFeedback.restoredPostIds.length +
                  " of " +
                  (undoFeedback.restoredPostIds.length + undoFeedback.conflicts.length) +
                  " changes."
                : undoFeedback.message}
            </div>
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

      {editingPost && (
        <div className="card" style={{ borderColor: "var(--text)" }}>
          <form onSubmit={savePostEdit}>
            <div className="card-header">
              <div>
                <h2 className="card-title">Edit {CHANNEL_META[editingPost.channel].label} post</h2>
                <p className="card-sub">Existing previews will need a fresh review.</p>
              </div>
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => setEditingPost(null)}>
                Cancel
              </button>
            </div>
            <div className="qp-edit">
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
                  type="time"
                  required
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
                  Save edit
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {activePreview && (
        <div key={activePreview.previewId} className="card qp-preview">
          <div className="qp-head">
            <div>
              <h2 aria-live="polite">
                {past
                  ? applied
                    ? "Plan applied"
                    : "Plan undone"
                  : stale
                    ? "Outdated preview"
                    : (trial ? summary + " proposed" : summary + (count === 1 ? " moves" : " move")) +
                      " · " +
                      activePreview.preservedPins.length +
                      " stay pinned"}
              </h2>
              <p className="screen-sub">
                {past ? "Original plan shown below. The calendar reflects the current queue." : subtitle}
              </p>
            </div>
            {stale ? (
              trial ? (
                <span className="pill pill-red">Replan in Experiments</span>
              ) : (
                <button disabled={busy} className="btn btn-primary" onClick={() => runPreview()}>
                  Refresh plan
                </button>
              )
            ) : (
              <span className={"pill " + (constraints.length ? "pill-amber" : "pill-green")}>
                {past ? "History" : constraints.length ? constraints.length + " unresolved" : "Preview only"}
              </span>
            )}
          </div>
          <div className="qp-split">
            <div className="qp-changes">
              {constraints.map((item) => (
                <div key={item.postId} className="qp-conflict">
                  <b>{item.title} · No available slot</b>
                  <p>{item.reason}</p>
                </div>
              ))}
              {activePreview.moves.map((m) => (
                <div key={m.postId} className="qp-diff" title={m.reason}>
                  <div className="qp-line">
                    <span className="qp-icon" style={{ background: CHANNEL_META[m.channel].color }}>
                      {CHANNEL_META[m.channel].shortLabel}
                    </span>
                    <div>
                      <b>{m.title}</b>
                      <small>{conciseMoveReason(m)}</small>
                    </div>
                  </div>
                  <div className="qp-when">
                    <span>
                      {shortDay(m.fromDate)} {m.fromTime}
                    </span>
                    <span>→</span>
                    <b>
                      {shortDay(m.toDate)} {m.toTime}
                    </b>
                  </div>
                </div>
              ))}
              {!count && !constraints.length && <p>Your queue already fits these rules.</p>}
            </div>
            <div className="qp-pins">
              <h3>Protected launch posts</h3>
              {activePreview.preservedPins.map((pin) => (
                <div className="qp-line" key={pin.postId}>
                  <span className="qp-icon" style={{ background: CHANNEL_META[pin.channel].color }}>
                    {CHANNEL_META[pin.channel].shortLabel}
                  </span>
                  <div>
                    <b>{pin.title}</b>
                    <small>
                      {shortDay(pin.scheduledDate)} · {pin.scheduledTime}
                    </small>
                  </div>
                </div>
              ))}
              {!activePreview.preservedPins.length && <p>No pins for this week.</p>}
            </div>
          </div>
          <div className="qp-actions">
            <div className="controls-row">
              <button className="btn btn-sm" disabled={busy} onClick={clearPreview}>
                Close preview
              </button>
              {nextEdit && (
                <button className="btn btn-sm" disabled={busy} onClick={() => openEditModal(nextEdit)}>
                  Edit a post
                </button>
              )}
            </div>
            {pending &&
              count > 0 &&
              (reviewerAuth.authenticated ? (
                <div className="controls-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={busy}
                      onChange={(e) => setConfirmed(e.target.checked)}
                    />{" "}
                    I reviewed the changes
                  </label>
                  <button className="btn btn-primary" disabled={!confirmed || busy} onClick={handleApply}>
                    Apply plan
                  </button>
                </div>
              ) : (
                <button className="btn btn-primary" disabled={busy} onClick={onRequestSignIn}>
                  Sign in to apply
                </button>
              ))}
          </div>
        </div>
      )}
      <div className="qp-week card">
        <div className="qp-head">
          <h2>Current schedule</h2>
          <span className="screen-sub">
            {queueState.posts.length} posts · {pins.length} pinned
          </span>
        </div>
        <div className="qp-calendar">
          {WEEK_DAYS.map((day) => {
            const items = [...(postsByDay.get(day.date) ?? [])].sort((a, b) =>
              a.scheduledTime.localeCompare(b.scheduledTime)
            );
            const flagged = blockedDates.includes(day.date) && !past;
            return (
              <div key={day.date} className="qp-day" data-flag={flagged}>
                <h3>
                  {shortDay(day.date)} <span>{flagged ? "Blocked" : items.length}</span>
                </h3>
                {items.length === 0 && <p>No posts</p>}
                {items.map((post) => (
                  <button
                    key={post.postId}
                    className="qp-post"
                    disabled={busy}
                    data-move={pending && movingPostIds.has(post.postId)}
                    title={post.tag + " · Edit post"}
                    onClick={() => openEditModal(post)}
                  >
                    <span className="qp-line">
                      <span className="qp-icon" style={{ background: CHANNEL_META[post.channel].color }}>
                        {CHANNEL_META[post.channel].shortLabel}
                      </span>
                      <span>{post.scheduledTime}</span>
                      {post.pinned && <span className="qp-pin">Pinned</span>}
                    </span>
                    <b>{post.title}</b>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <details>
        <summary>
          <span className="summary-left">Tag rules, preview details &amp; MCP</span>
          <span className="mono" style={{ color: "var(--muted)" }}>
            Queue v{queueState.queueRevision}
            {activePreview ? ` · ${activePreview.previewId}` : ""}
          </span>
        </summary>
        <div className="details-body">
          {activePreview && (
            <div style={{ marginBottom: 12, fontSize: 12.5, color: "var(--text-secondary)" }}>
              <strong>Active preview:</strong> <code className="mono">{activePreview.previewId}</code> ·
              Source: <code className="mono">{activePreview.source}</code> · Base rev:{" "}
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
            <code className="mono">/?previewId=...</code> for human review. MCP has no Apply tool and no
            access to reviewer credentials or HMAC approval grants.
          </p>
        </div>
      </details>
    </section>
  );
};
