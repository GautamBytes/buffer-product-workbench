import React, { useState } from "react";
import {
  CHANNEL_META,
  type ChannelId,
  type ContentExperimentEvaluation,
  type QueuePreview
} from "../../shared/types.js";
import { createExperiment, planNextExperimentTrial } from "../api.js";

interface Props {
  experiments: ContentExperimentEvaluation[];
  onRefresh: () => Promise<void>;
  onOpenPlannedTrial: (preview: QueuePreview) => void;
}

function incompleteHeadline(exp: ContentExperimentEvaluation): string {
  const missingB = exp.groupB.missingTargetSnapshotCount;
  const missingA = exp.groupA.missingTargetSnapshotCount;
  if (missingB === 2 && missingA === 0 && exp.groupB.label.toLowerCase().includes("afternoon")) {
    return `Two afternoon posts still need ${exp.targetAgeHours}-hour data`;
  }
  const totalMissing = missingA + missingB;
  if (totalMissing > 0) {
    return `${totalMissing} trial post${totalMissing === 1 ? "" : "s"} still need ${exp.targetAgeHours}-hour data`;
  }
  return `Not enough matched ${exp.targetAgeHours}-hour posts yet`;
}

export const ContentExperimentsTab: React.FC<Props> = ({
  experiments,
  onRefresh,
  onOpenPlannedTrial
}) => {
  const [selectedId, setSelectedId] = useState<string>(
    experiments[0]?.experimentId ?? "exp_notes_timing_skewed"
  );
  const [viewMode, setViewMode] = useState<"same_age" | "lifetime">("same_age");
  const [busy, setBusy] = useState(false);

  const [newName, setNewName] = useState("Notes 2.0 Hook Test — Question vs Direct");
  const [newObs, setNewObs] = useState(
    "Insights Takeaways noticed question-led LinkedIn carousels earned slightly higher saves."
  );
  const [newHyp, setNewHyp] = useState(
    "Comparing question hooks vs direct hooks on LinkedIn carousels at 48h post age will show whether the gap holds."
  );
  const [newChannel, setNewChannel] = useState<ChannelId>("linkedin");
  const [newFormat, setNewFormat] = useState("carousel");
  const [newGroupA, setNewGroupA] = useState("Question Hook (09:00 UTC)");
  const [newGroupB, setNewGroupB] = useState("Direct Hook (15:00 UTC)");

  const active =
    experiments.find((e) => e.experimentId === selectedId) ?? experiments[0] ?? null;

  if (!active) {
    return <div className="card">No experiments found.</div>;
  }

  const isInconclusive = active.verdict === "INCONCLUSIVE";

  const handlePlanNextTrial = async () => {
    setBusy(true);
    try {
      const preview = await planNextExperimentTrial(active.experimentId);
      onOpenPlannedTrial(preview);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExperiment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await createExperiment({
        name: newName,
        observation: newObs,
        hypothesis: newHyp,
        channel: newChannel,
        postFormat: newFormat,
        variableName: "hook_style",
        groupALabel: newGroupA,
        groupBLabel: newGroupB,
        primaryMetric: "engagements",
        targetAgeHours: 48,
        minPostsPerGroup: 3
      });
      await onRefresh();
      setSelectedId(created.experimentId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="screen-head">
        <div>
          <h1 className="screen-title">Content Experiments</h1>
          <p className="screen-sub">
            {CHANNEL_META[active.channel].label} · {active.postFormat} · {active.targetAgeHours}
            -hour matched window · Requires {active.minPostsPerGroup} posts per group
          </p>
        </div>
        <div className="controls-row">
          <div className="segmented" role="tablist" aria-label="Experiment cohort">
            {experiments.map((exp) => (
              <button
                key={exp.experimentId}
                type="button"
                className={exp.experimentId === active.experimentId ? "active" : ""}
                onClick={() => {
                  setSelectedId(exp.experimentId);
                  setViewMode("same_age");
                }}
              >
                {exp.experimentId === "exp_notes_timing_skewed"
                  ? "Incomplete Cohort"
                  : exp.experimentId === "exp_notes_timing_complete"
                    ? "Complete 48h Cohort"
                    : exp.name.slice(0, 24)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Hero decision card */}
      <div className={`exp-hero ${isInconclusive && viewMode === "same_age" ? "inconclusive" : ""}`}>
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 16,
            flexWrap: "wrap"
          }}
        >
          <div style={{ maxWidth: 740 }}>
            <div className="controls-row" style={{ marginBottom: 8 }}>
              <span
                className={`pill ${
                  viewMode === "lifetime"
                    ? "pill-amber"
                    : isInconclusive
                      ? "pill-amber"
                      : "pill-green"
                }`}
              >
                {viewMode === "lifetime"
                  ? "Raw Lifetime View (Age-Skewed)"
                  : isInconclusive
                    ? "Inconclusive · Verdict Withheld"
                    : `Observed at ${active.targetAgeHours}h`}
              </span>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                {active.groupA.comparableCount}/{active.minPostsPerGroup} {active.groupALabel} ·{" "}
                {active.groupB.comparableCount}/{active.minPostsPerGroup} {active.groupBLabel}
              </span>
            </div>

            {viewMode === "lifetime" ? (
              <>
                <h2 className="exp-hero-title">{active.lifetimeHeadline}</h2>
                <p style={{ margin: "6px 0 0", fontSize: 13.5, color: "var(--text-secondary)" }}>
                  {active.lifetimeSkewWarning ??
                    "Post ages are balanced here — switch to the 48-hour snapshot window to verify."}
                </p>
              </>
            ) : isInconclusive ? (
              <>
                <h2 className="exp-hero-title">{incompleteHeadline(active)}</h2>
                <p style={{ margin: "6px 0 0", fontSize: 13.5, color: "var(--text-secondary)" }}>
                  Older morning posts look higher on raw lifetime totals (
                  {active.groupA.lifetimeAvgMetric} vs {active.groupB.lifetimeAvgMetric} avg{" "}
                  {active.primaryMetric}), but morning posts average {active.groupA.avgAgeHours}h
                  old versus {active.groupB.avgAgeHours}h for afternoon. We withhold a verdict until
                  both slots reach {active.minPostsPerGroup} verified {active.targetAgeHours}-hour
                  snapshots.
                </p>
              </>
            ) : (
              <>
                <h2 className="exp-hero-title">{active.verdictLabel}</h2>
                <p style={{ margin: "6px 0 0", fontSize: 13.5, color: "var(--text-secondary)" }}>
                  {active.verdictExplanation}
                </p>
              </>
            )}
          </div>

          <div className="controls-row" style={{ flexDirection: "column", alignItems: "flex-end" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={handlePlanNextTrial}
            >
              Plan Next Trial in Queue Planner
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => setViewMode((m) => (m === "same_age" ? "lifetime" : "same_age"))}
            >
              {viewMode === "same_age"
                ? "Compare misleading lifetime totals"
                : `Back to ${active.targetAgeHours}-hour matched view`}
            </button>
          </div>
        </div>

        <div
          style={{
            fontSize: 12,
            color: "var(--muted)",
            borderTop: "1px solid var(--border)",
            paddingTop: 10
          }}
        >
          <strong>Evidence guardrail:</strong> {active.causationDisclaimer}
        </div>
      </div>

      {/* Group comparison cards: clearly muted/secondary when incomplete so they never imply a winner */}
      {isInconclusive && viewMode === "same_age" ? (
        <div className="card-subtle">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              marginBottom: 10,
              flexWrap: "wrap"
            }}
          >
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>
              Preliminary {active.targetAgeHours}-hour averages (incomplete — do not treat as a
              winner)
            </span>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>
              Waiting for {active.groupB.missingTargetSnapshotCount} afternoon post(s) to reach{" "}
              {active.targetAgeHours}h
            </span>
          </div>
          <div className="exp-compare-grid">
            {[active.groupA, active.groupB].map((g) => (
              <div
                key={g.groupKey}
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 9,
                  padding: "11px 14px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{g.label}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                    {g.comparableCount} of {active.minPostsPerGroup} matched {active.targetAgeHours}h
                    snapshots · avg age {g.avgAgeHours}h
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div className="metric-secondary">
                    {g.sameAgeAvgMetric !== null ? g.sameAgeAvgMetric : "—"}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>
                    prelim. {active.primaryMetric}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="exp-compare-grid">
          {[active.groupA, active.groupB].map((g) => (
            <div key={g.groupKey} className="card">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8
                }}
              >
                <strong style={{ fontSize: 14 }}>{g.label}</strong>
                <span
                  className={`pill ${
                    g.comparableCount >= active.minPostsPerGroup ? "pill-green" : "pill-amber"
                  }`}
                >
                  {g.comparableCount}/{active.minPostsPerGroup} matched {active.targetAgeHours}h
                </span>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  gap: 18,
                  marginTop: 10,
                  flexWrap: "wrap"
                }}
              >
                <div>
                  <div style={{ fontSize: 11, color: "var(--muted)", textTransform: "uppercase" }}>
                    {viewMode === "lifetime"
                      ? `Lifetime avg ${active.primaryMetric}`
                      : `${active.targetAgeHours}h avg ${active.primaryMetric}`}
                  </div>
                  <div className="metric-big">
                    {viewMode === "lifetime"
                      ? g.lifetimeAvgMetric
                      : g.sameAgeAvgMetric !== null
                        ? g.sameAgeAvgMetric
                        : "—"}
                  </div>
                </div>
                <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
                  <div>
                    Sample: <strong>{g.comparableCount}</strong> verified {active.postFormat}s (
                    {g.totalPosts} total)
                  </div>
                  <div>
                    Avg post age: <strong>{g.avgAgeHours}h</strong>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Detailed snapshots one level down */}
      <details>
        <summary>
          <span className="summary-left">
            Underlying posts &amp; {active.targetAgeHours}-hour snapshots ({active.posts.length}{" "}
            posts)
          </span>
          <span className="mono" style={{ color: "var(--muted)" }}>
            Clock: {active.evaluationNowIso}
          </span>
        </summary>
        <div className="details-body">
          <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--muted)" }}>
            <strong>Observation:</strong> {active.observation}
          </p>
          {active.posts.length === 0 ? (
            <p style={{ margin: 0, color: "var(--muted)" }}>
              No published posts yet. Click <strong>Plan Next Trial in Queue Planner</strong> above
              to schedule comparable trial slots.
            </p>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Post &amp; Published At</th>
                  <th>Age</th>
                  <th>Lifetime</th>
                  <th>{active.targetAgeHours}h Snapshot</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {active.posts.map((p) => (
                  <tr key={p.expPostId}>
                    <td>
                      <span className="pill">
                        {p.groupKey === "A" ? active.groupALabel : active.groupBLabel}
                      </span>
                    </td>
                    <td>
                      <strong>{p.title}</strong>
                      <div className="mono" style={{ color: "var(--muted)", fontSize: 11 }}>
                        {p.publishedAt} · {p.channel} {p.postFormat}
                      </div>
                    </td>
                    <td className="mono">{p.postAgeHoursNow}h</td>
                    <td className="mono">{p.lifetimeEngagements}</td>
                    <td className="mono">
                      {p.targetAgeSnapshot ? (
                        <>
                          <strong>{p.targetAgeSnapshot.engagements}</strong>{" "}
                          <span style={{ color: "var(--muted)" }}>
                            (@ {p.targetAgeSnapshot.actualAgeHours}h)
                          </span>
                        </>
                      ) : (
                        <span style={{ color: "var(--amber-text)", fontWeight: 600 }}>
                          {p.exclusionReason?.startsWith("Invalid")
                            ? `Invalid ${active.targetAgeHours}h timestamp`
                            : `Missing ${active.targetAgeHours}h snapshot`}
                        </span>
                      )}
                    </td>
                    <td>
                      {p.exclusionReason ? (
                        <span className="pill pill-amber">{p.exclusionReason}</span>
                      ) : (
                        <span className="pill pill-green">Comparable</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </details>

      <details>
        <summary>
          <span className="summary-left">Define a new pre-registered trial before scheduling</span>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            Lock format, metric &amp; minimum sample upfront
          </span>
        </summary>
        <div className="details-body">
          <form onSubmit={handleCreateExperiment}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div className="field-group">
                <label className="field-label">Experiment name</label>
                <input
                  className="input"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">Channel &amp; format</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <select
                    className="input"
                    value={newChannel}
                    onChange={(e) => setNewChannel(e.target.value as ChannelId)}
                  >
                    <option value="linkedin">LinkedIn</option>
                    <option value="instagram">Instagram</option>
                    <option value="threads">Threads</option>
                  </select>
                  <input
                    className="input"
                    value={newFormat}
                    onChange={(e) => setNewFormat(e.target.value)}
                  />
                </div>
              </div>
              <div className="field-group">
                <label className="field-label">Group A label</label>
                <input
                  className="input"
                  value={newGroupA}
                  onChange={(e) => setNewGroupA(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">Group B label</label>
                <input
                  className="input"
                  value={newGroupB}
                  onChange={(e) => setNewGroupB(e.target.value)}
                />
              </div>
            </div>
            <div className="field-group">
              <label className="field-label">Insights observation</label>
              <input
                className="input"
                value={newObs}
                onChange={(e) => setNewObs(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label">Hypothesis</label>
              <input
                className="input"
                value={newHyp}
                onChange={(e) => setNewHyp(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              Save Trial Definition
            </button>
          </form>
        </div>
      </details>
    </>
  );
};
