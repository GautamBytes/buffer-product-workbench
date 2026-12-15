import "./trials.css";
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
    return `${totalMissing} trial post${totalMissing === 1 ? "" : "s"} still need${totalMissing === 1 ? "s" : ""} ${exp.targetAgeHours}-hour data`;
  }
  return `Not enough matched ${exp.targetAgeHours}-hour posts yet`;
}

export const ContentExperimentsTab: React.FC<Props> = ({ experiments, onRefresh, onOpenPlannedTrial }) => {
  const [selectedId, setSelectedId] = useState<string>("exp_notes_timing_skewed");
  const [viewMode, setViewMode] = useState<"same_age" | "lifetime">("lifetime");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [newName, setNewName] = useState("Notes 2.0 Hook Test · Question vs Direct");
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

  const active = experiments.find((e) => e.experimentId === selectedId) ?? experiments[0] ?? null;

  if (!active) {
    return <div className="card">No experiments found.</div>;
  }

  const isInconclusive = active.verdict === "INCONCLUSIVE";

  const handlePlanNextTrial = async () => {
    setError("");
    setBusy(true);
    try {
      const preview = await planNextExperimentTrial(active.experimentId);
      onOpenPlannedTrial(preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cannot save this trial.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExperiment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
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
      setViewMode("same_age");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cannot save this trial.");
    } finally {
      setBusy(false);
    }
  };

  const lifetime = viewMode === "lifetime";
  const groups = [active.groupA, active.groupB];
  const scale = Math.max(1, ...groups.flatMap((g) => [g.lifetimeAvgMetric, g.sameAgeAvgMetric ?? 0]));
  const timing = active.variableName === "posting_time";
  const empty = !active.posts.length;
  const [a, b] = groups;
  const skew = Boolean(active.lifetimeSkewWarning);
  const high = Math.max(a.sameAgeAvgMetric ?? 0, b.sameAgeAvgMetric ?? 0);
  const low = Math.min(a.sameAgeAvgMetric ?? 0, b.sameAgeAvgMetric ?? 0);
  const higher = high === a.sameAgeAvgMetric ? a : b;
  const difference = low > 0 ? (((high - low) * 100) / low).toFixed(1) + "%" : String(high - low);
  const headline = empty
    ? "Ready for the first posts"
    : lifetime
      ? skew
        ? "Older posts have a head start"
        : "Check the same time window"
      : isInconclusive
        ? incompleteHeadline(active)
        : a.sameAgeAvgMetric === b.sameAgeAvgMetric
          ? "Both groups averaged the same"
          : higher.label.split(" (")[0] + " averaged " + difference + " more " + active.primaryMetric;
  const explanation = empty
    ? "Plan a pair of posts to start collecting evidence."
    : lifetime
      ? `The two groups average ${a.avgAgeHours}h and ${b.avgAgeHours}h since publication. Compare each post at ${active.targetAgeHours} hours to give both groups equal time.`
      : isInconclusive
        ? `Each group needs ${active.minPostsPerGroup} matching posts. Only ${a.comparableCount + b.comparableCount} of ${active.posts.length} posts qualify so far. Check the post details before drawing a conclusion.`
        : `Across ${a.comparableCount + b.comparableCount} comparable posts, ${a.label} averaged ${a.sameAgeAvgMetric} ${active.primaryMetric} and ${b.label} averaged ${b.sameAgeAvgMetric}.`;

  return (
    <section className="trials">
      <div className="screen-head">
        <div>
          <h1 className="screen-title">Content experiments</h1>
          <p className="screen-sub">
            {CHANNEL_META[active.channel].label} · {active.postFormat} ·{" "}
            {timing ? "Posting time" : active.name} · {active.minPostsPerGroup} posts required per group
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Trial samples">
          {experiments.map((exp) => (
            <button
              key={exp.experimentId}
              type="button"
              className={exp.experimentId === active.experimentId ? "active" : ""}
              aria-pressed={exp.experimentId === active.experimentId}
              disabled={busy}
              onClick={() => {
                if (exp.experimentId === active.experimentId) return;
                setSelectedId(exp.experimentId);
                setError("");
                setViewMode("same_age");
              }}
            >
              {exp.experimentId === "exp_notes_timing_skewed"
                ? "In progress"
                : exp.experimentId === "exp_notes_timing_complete"
                  ? "Complete trial"
                  : exp.name.slice(0, 24)}
            </button>
          ))}
        </div>
      </div>
      {error && (
        <div className="banner banner-red" role="alert">
          {error}
        </div>
      )}
      <div className="trial-board">
        <div className="trial-chart">
          <div className="trial-flex">
            <h2>Average {active.primaryMetric} per post</h2>
            <div className="segmented" role="group" aria-label="Measurement window">
              <button
                type="button"
                className={lifetime ? "active" : ""}
                aria-pressed={lifetime}
                onClick={() => setViewMode("lifetime")}
              >
                Lifetime
              </button>
              <button
                type="button"
                className={!lifetime ? "active" : ""}
                aria-pressed={!lifetime}
                onClick={() => setViewMode("same_age")}
              >
                At {active.targetAgeHours} hours
              </button>
            </div>
          </div>
          {groups.map((g) => {
            const value = lifetime && g.totalPosts ? g.lifetimeAvgMetric : g.sameAgeAvgMetric;
            const missing = Math.max(0, active.minPostsPerGroup - g.comparableCount);
            return (
              <div className="trial-row" key={g.groupKey}>
                <div className="trial-flex">
                  <b>{g.label}</b>
                  <strong>{value ?? "–"}</strong>
                </div>
                <div className="trial-track" aria-hidden="true">
                  <span
                    className={lifetime ? "unmatched" : missing ? "partial" : ""}
                    style={{ width: ((value ?? 0) / scale) * 100 + "%" }}
                  />
                </div>
                <div className="trial-flex">
                  <small>
                    {lifetime
                      ? g.totalPosts + " posts · " + g.avgAgeHours + "h old on average"
                      : g.comparableCount + " of " + active.minPostsPerGroup + " required snapshots"}
                  </small>
                  {!lifetime && missing > 0 && <span className="pill pill-amber">{missing} more needed</span>}
                </div>
              </div>
            );
          })}
        </div>
        <div className={"trial-explanation " + (lifetime || isInconclusive ? "wait" : "")} aria-live="polite">
          <span className={"pill " + (lifetime || isInconclusive ? "pill-amber" : "pill-green")}>
            {lifetime
              ? "Lifetime view · No verdict"
              : isInconclusive
                ? "Inconclusive"
                : "Observed difference"}
          </span>
          <h2>{headline}</h2>
          <p>{explanation}</p>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={handlePlanNextTrial}>
            Plan next trial
          </button>
        </div>
      </div>
      <div className="trial-caption">
        These results are observational. Topic, hook and publishing day can also affect {active.primaryMetric}
        .
      </div>
      {/* Detailed snapshots one level down */}
      <details>
        <summary>
          <span className="summary-left">
            Underlying posts &amp; {active.targetAgeHours}-hour snapshots ({active.posts.length} posts)
          </span>
          <span className="mono" style={{ color: "var(--muted)" }}>
            Clock: {active.evaluationNowIso}
          </span>
        </summary>
        <div className="details-body">
          <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--muted)" }}>
            {active.observation}
            <br />
            {active.hypothesis}
          </p>
          {active.posts.length === 0 ? (
            <p style={{ margin: 0, color: "var(--muted)" }}>
              No published posts yet. Click <strong>Plan next trial</strong> above to schedule comparable
              trial slots.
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
                    <td className="mono">
                      {active.primaryMetric === "clicks"
                        ? p.lifetimeClicks
                        : active.primaryMetric === "impressions"
                          ? p.lifetimeImpressions
                          : p.lifetimeEngagements}
                    </td>
                    <td className="mono">
                      {p.targetAgeSnapshot ? (
                        <>
                          <strong>{p.targetAgeSnapshot[active.primaryMetric]}</strong>{" "}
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

      <details key={active.experimentId}>
        <summary>
          <span className="summary-left">Define a new pre-registered trial before scheduling</span>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            Lock format, metric &amp; minimum sample upfront
          </span>
        </summary>
        <div className="details-body">
          <form onSubmit={handleCreateExperiment}>
            <div className="trial-form">
              <div className="field-group">
                <label className="field-label">Experiment name</label>
                <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} />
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
                  <input className="input" value={newFormat} onChange={(e) => setNewFormat(e.target.value)} />
                </div>
              </div>
              <div className="field-group">
                <label className="field-label">Group A label</label>
                <input className="input" value={newGroupA} onChange={(e) => setNewGroupA(e.target.value)} />
              </div>
              <div className="field-group">
                <label className="field-label">Group B label</label>
                <input className="input" value={newGroupB} onChange={(e) => setNewGroupB(e.target.value)} />
              </div>
            </div>
            <div className="field-group">
              <label className="field-label">Insights observation</label>
              <input className="input" value={newObs} onChange={(e) => setNewObs(e.target.value)} />
            </div>
            <div className="field-group">
              <label className="field-label">Hypothesis</label>
              <input className="input" value={newHyp} onChange={(e) => setNewHyp(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              Save Trial Definition
            </button>
          </form>
        </div>
      </details>
    </section>
  );
};
