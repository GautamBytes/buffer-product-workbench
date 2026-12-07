import crypto from "node:crypto";
import type {
  ChannelId,
  ContentExperimentEvaluation,
  ExperimentGroupStats,
  ExperimentPostRecord,
  ExperimentSnapshot,
  QueuePreview
} from "../shared/types.js";
import { WorkbenchDatabase } from "./db.js";
import { QueuePlannerService } from "./queuePlanner.js";
import { CAMPAIGN_ID, FIXTURE_CLOCK_ISO } from "./seedData.js";

const SNAPSHOT_WINDOW_TOLERANCE_HOURS = 1.0;

function metricValue(
  metric: "engagements" | "impressions" | "clicks",
  obj: { impressions: number; engagements: number; clicks: number }
): number {
  if (metric === "impressions") return obj.impressions;
  if (metric === "clicks") return obj.clicks;
  return obj.engagements;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function parseExpectedUtcTime(label: string): { hour: number; minute: number; text: string } | null {
  const match = label.match(/\b(\d{2}):(\d{2})\s*UTC\b/i);
  if (!match) return null;
  return {
    hour: Number(match[1]),
    minute: Number(match[2]),
    text: `${match[1]}:${match[2]} UTC`
  };
}

function formatUtcHm(iso: string): { hour: number; minute: number; text: string } | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return { hour: d.getUTCHours(), minute: d.getUTCMinutes(), text: `${hh}:${mm} UTC` };
}

export class ContentExperimentsService {
  constructor(
    private readonly wb: WorkbenchDatabase,
    private readonly planner: QueuePlannerService,
    private readonly evaluationNowIso: string = FIXTURE_CLOCK_ISO
  ) {}

  public listExperiments(): ContentExperimentEvaluation[] {
    const rows = this.wb.db
      .prepare("SELECT experiment_id FROM experiments ORDER BY rowid ASC")
      .all() as Array<{ experiment_id: string }>;
    return rows.map((r) => this.evaluateExperiment(r.experiment_id));
  }

  public createExperiment(input: {
    name: string;
    observation: string;
    hypothesis: string;
    channel: ChannelId;
    postFormat: string;
    variableName: string;
    groupALabel: string;
    groupBLabel: string;
    primaryMetric: "engagements" | "impressions" | "clicks";
    targetAgeHours: number;
    minPostsPerGroup: number;
  }): ContentExperimentEvaluation {
    const experimentId = `exp_${crypto.randomBytes(4).toString("hex")}`;
    this.wb.db
      .prepare(
        `INSERT INTO experiments (
          experiment_id, campaign_id, name, observation, hypothesis, channel, post_format,
          variable_name, group_a_label, group_b_label, primary_metric, target_age_hours,
          min_posts_per_group, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        experimentId,
        CAMPAIGN_ID,
        input.name,
        input.observation,
        input.hypothesis,
        input.channel,
        input.postFormat,
        input.variableName,
        input.groupALabel,
        input.groupBLabel,
        input.primaryMetric,
        input.targetAgeHours,
        input.minPostsPerGroup,
        new Date().toISOString()
      );
    return this.evaluateExperiment(experimentId);
  }

  public evaluateExperiment(
    experimentId: string,
    overrideNowIso?: string
  ): ContentExperimentEvaluation {
    const nowIso = overrideNowIso ?? this.evaluationNowIso;
    const nowMs = Date.parse(nowIso);
    const exp = this.wb.db
      .prepare("SELECT * FROM experiments WHERE experiment_id = ?")
      .get(experimentId) as Record<string, unknown> | undefined;
    if (!exp) {
      throw new Error(`Experiment '${experimentId}' not found.`);
    }

    const channel = String(exp.channel) as ChannelId;
    const postFormat = String(exp.post_format);
    const variableName = String(exp.variable_name);
    const primaryMetric = String(exp.primary_metric) as "engagements" | "impressions" | "clicks";
    const targetAgeHours = Number(exp.target_age_hours);
    const minPostsPerGroup = Number(exp.min_posts_per_group);
    const groupALabel = String(exp.group_a_label);
    const groupBLabel = String(exp.group_b_label);
    const expectedTimeA = variableName === "posting_time" ? parseExpectedUtcTime(groupALabel) : null;
    const expectedTimeB = variableName === "posting_time" ? parseExpectedUtcTime(groupBLabel) : null;

    const postRows = this.wb.db
      .prepare(
        "SELECT * FROM experiment_posts WHERE experiment_id = ? ORDER BY group_key ASC, published_at ASC"
      )
      .all(experimentId) as Record<string, unknown>[];

    const invalidSnapshotPostIds = new Set<string>();

    const posts: ExperimentPostRecord[] = postRows.map((p) => {
      const expPostId = String(p.exp_post_id);
      const groupKey = String(p.group_key) as "A" | "B";
      const publishedAt = String(p.published_at);
      const publishedMs = Date.parse(publishedAt);
      const computedAgeHours =
        Number.isFinite(publishedMs) && Number.isFinite(nowMs)
          ? round1(Math.max(0, (nowMs - publishedMs) / 3_600_000))
          : Number(p.post_age_hours_now);

      const snapRows = this.wb.db
        .prepare("SELECT * FROM metric_snapshots WHERE exp_post_id = ? ORDER BY age_hours ASC")
        .all(expPostId) as Record<string, unknown>[];

      const snapshots: ExperimentSnapshot[] = snapRows.map((s) => {
        const capturedAt = String(s.captured_at);
        const capturedMs = Date.parse(capturedAt);
        const actualAgeHours =
          Number.isFinite(capturedMs) && Number.isFinite(publishedMs)
            ? round1((capturedMs - publishedMs) / 3_600_000)
            : -1;
        const declaredAge = Number(s.age_hours);
        const validForTargetWindow =
          declaredAge === targetAgeHours &&
          Number.isFinite(capturedMs) &&
          capturedMs <= nowMs &&
          Math.abs(actualAgeHours - targetAgeHours) <= SNAPSHOT_WINDOW_TOLERANCE_HOURS;

        return {
          snapshotId: String(s.snapshot_id),
          expPostId,
          ageHours: declaredAge,
          actualAgeHours,
          validForTargetWindow,
          capturedAt,
          impressions: Number(s.impressions),
          engagements: Number(s.engagements),
          clicks: Number(s.clicks)
        };
      });

      const pChannel = String(p.channel) as ChannelId;
      const pFormat = String(p.post_format);
      const comparableFormat = pChannel === channel && pFormat === postFormat;

      // Verify publishedAt UTC time matches assigned timing group
      const expectedSlot = groupKey === "A" ? expectedTimeA : expectedTimeB;
      const actualUtcHm = formatUtcHm(publishedAt);
      let timeGroupValid = true;
      let timeGroupError: string | null = null;
      if (expectedSlot && actualUtcHm) {
        const expectedMins = expectedSlot.hour * 60 + expectedSlot.minute;
        const actualMins = actualUtcHm.hour * 60 + actualUtcHm.minute;
        if (Math.abs(actualMins - expectedMins) > 30) {
          timeGroupValid = false;
          timeGroupError = `Mislabeled time group: assigned to ${
            groupKey === "A" ? groupALabel : groupBLabel
          }, but publishedAt is ${actualUtcHm.text}.`;
        }
      }

      // Verify snapshot age strictly from capturedAt - publishedAt
      const declaredTargetSnap = snapshots.find((s) => s.ageHours === targetAgeHours) ?? null;
      const validTargetSnap = snapshots.find((s) => s.validForTargetWindow) ?? null;

      let exclusionReason: string | null = null;
      if (!comparableFormat) {
        exclusionReason = `Incomparable format/channel (${pChannel} ${pFormat} vs required ${channel} ${postFormat}).`;
      } else if (!timeGroupValid && timeGroupError) {
        exclusionReason = timeGroupError;
      } else if (!validTargetSnap && declaredTargetSnap) {
        invalidSnapshotPostIds.add(expPostId);
        exclusionReason = `Invalid ${targetAgeHours}h snapshot timestamp: capturedAt - publishedAt is ${declaredTargetSnap.actualAgeHours}h (expected ${targetAgeHours}h ± ${SNAPSHOT_WINDOW_TOLERANCE_HOURS}h).`;
      } else if (!validTargetSnap) {
        exclusionReason = `Missing ${targetAgeHours}h snapshot (post age is ${computedAgeHours}h at ${nowIso}; not comparable yet).`;
      }

      return {
        expPostId,
        experimentId,
        groupKey,
        title: String(p.title),
        channel: pChannel,
        postFormat: pFormat,
        publishedAt,
        timeSlotLabel: actualUtcHm ? actualUtcHm.text : String(p.time_slot_label),
        postAgeHoursNow: computedAgeHours,
        lifetimeImpressions: Number(p.lifetime_impressions),
        lifetimeEngagements: Number(p.lifetime_engagements),
        lifetimeClicks: Number(p.lifetime_clicks),
        snapshots,
        targetAgeSnapshot: validTargetSnap,
        comparableFormat,
        timeGroupValid,
        exclusionReason
      };
    });

    const summarizeGroup = (groupKey: "A" | "B", label: string): ExperimentGroupStats => {
      const grp = posts.filter((p) => p.groupKey === groupKey);
      const totalPosts = grp.length;
      const avgAgeHours =
        totalPosts > 0
          ? round1(grp.reduce((sum, p) => sum + p.postAgeHoursNow, 0) / totalPosts)
          : 0;
      const lifetimeAvgMetric =
        totalPosts > 0
          ? round1(
              grp.reduce(
                (sum, p) =>
                  sum +
                  metricValue(primaryMetric, {
                    impressions: p.lifetimeImpressions,
                    engagements: p.lifetimeEngagements,
                    clicks: p.lifetimeClicks
                  }),
                0
              ) / totalPosts
            )
          : 0;

      const comparable = grp.filter(
        (p) => p.comparableFormat && p.timeGroupValid && p.targetAgeSnapshot !== null
      );
      const invalidTargetSnapshotCount = grp.filter((p) =>
        invalidSnapshotPostIds.has(p.expPostId)
      ).length;
      const mislabeledTimeGroupCount = grp.filter(
        (p) => p.comparableFormat && !p.timeGroupValid
      ).length;
      const missingTargetSnapshotCount = grp.filter(
        (p) =>
          p.comparableFormat &&
          p.timeGroupValid &&
          p.targetAgeSnapshot === null &&
          !invalidSnapshotPostIds.has(p.expPostId)
      ).length;
      const incomparableFormatCount = grp.filter((p) => !p.comparableFormat).length;

      const sameAgeAvgMetric =
        comparable.length > 0
          ? round1(
              comparable.reduce(
                (sum, p) => sum + metricValue(primaryMetric, p.targetAgeSnapshot!),
                0
              ) / comparable.length
            )
          : null;

      return {
        groupKey,
        label,
        totalPosts,
        avgAgeHours,
        lifetimeAvgMetric,
        comparableCount: comparable.length,
        missingTargetSnapshotCount,
        invalidTargetSnapshotCount,
        mislabeledTimeGroupCount,
        incomparableFormatCount,
        sameAgeAvgMetric
      };
    };

    const groupA = summarizeGroup("A", groupALabel);
    const groupB = summarizeGroup("B", groupBLabel);

    let lifetimeHeadline = "No published posts recorded yet.";
    if (groupA.totalPosts > 0 && groupB.totalPosts > 0) {
      const higher = groupA.lifetimeAvgMetric >= groupB.lifetimeAvgMetric ? groupA : groupB;
      const lower = higher === groupA ? groupB : groupA;
      const pct =
        lower.lifetimeAvgMetric > 0
          ? Math.round(
              ((higher.lifetimeAvgMetric - lower.lifetimeAvgMetric) / lower.lifetimeAvgMetric) * 100
            )
          : 0;
      lifetimeHeadline = `Naive lifetime totals favor ${higher.label} (${higher.lifetimeAvgMetric} vs ${lower.lifetimeAvgMetric} avg ${primaryMetric}, +${pct}%).`;
    }

    const ageRatio =
      Math.min(groupA.avgAgeHours, groupB.avgAgeHours) > 0
        ? Math.max(groupA.avgAgeHours, groupB.avgAgeHours) /
          Math.min(groupA.avgAgeHours, groupB.avgAgeHours)
        : 1;
    const lifetimeSkewWarning =
      ageRatio >= 1.5
        ? `Post-age skew detected (clock ${nowIso}): ${groupA.label} posts average ${groupA.avgAgeHours}h old vs ${groupB.label} at ${groupB.avgAgeHours}h old. Lifetime totals give older posts extra days to accumulate ${primaryMetric}.`
        : null;

    const describeExclusions = (g: ExperimentGroupStats): string => {
      const parts: string[] = [];
      if (g.missingTargetSnapshotCount > 0) {
        parts.push(`${g.missingTargetSnapshotCount} missing ${targetAgeHours}h snapshot`);
      }
      if (g.invalidTargetSnapshotCount > 0) {
        parts.push(`${g.invalidTargetSnapshotCount} invalid ${targetAgeHours}h timestamp`);
      }
      if (g.mislabeledTimeGroupCount > 0) {
        parts.push(`${g.mislabeledTimeGroupCount} mislabeled time group`);
      }
      if (g.incomparableFormatCount > 0) {
        parts.push(`${g.incomparableFormatCount} incomparable format`);
      }
      return parts.length > 0 ? ` (${parts.join(", ")})` : "";
    };

    const missingEvidenceReasons: string[] = [];
    if (groupA.comparableCount < minPostsPerGroup) {
      missingEvidenceReasons.push(
        `${groupA.label} has only ${groupA.comparableCount}/${minPostsPerGroup} valid ${targetAgeHours}h ${postFormat} snapshot(s)${describeExclusions(groupA)}.`
      );
    }
    if (groupB.comparableCount < minPostsPerGroup) {
      missingEvidenceReasons.push(
        `${groupB.label} has only ${groupB.comparableCount}/${minPostsPerGroup} valid ${targetAgeHours}h ${postFormat} snapshot(s)${describeExclusions(groupB)}.`
      );
    }

    const isInconclusive =
      missingEvidenceReasons.length > 0 ||
      groupA.sameAgeAvgMetric === null ||
      groupB.sameAgeAvgMetric === null;

    let verdict: ContentExperimentEvaluation["verdict"] = "INCONCLUSIVE";
    let verdictLabel = "Inconclusive — Withholding Verdict";
    let verdictExplanation =
      "Not enough verified same-age snapshots to compare groups honestly. Wait for pending posts to reach " +
      `${targetAgeHours}h or schedule additional comparable ${postFormat} trials.`;

    if (!isInconclusive && groupA.sameAgeAvgMetric !== null && groupB.sameAgeAvgMetric !== null) {
      verdict = "OBSERVED_DIFFERENCE";
      const higher = groupA.sameAgeAvgMetric >= groupB.sameAgeAvgMetric ? groupA : groupB;
      const lower = higher === groupA ? groupB : groupA;
      const hiVal = higher.sameAgeAvgMetric!;
      const loVal = lower.sameAgeAvgMetric!;
      const diffPct = loVal > 0 ? round1(((hiVal - loVal) / loVal) * 100) : 0;
      verdictLabel = `Observed Difference at ${targetAgeHours}h (${higher.label} +${diffPct}%)`;
      verdictExplanation =
        `Across ${groupA.comparableCount + groupB.comparableCount} verified age-matched ${channel} ${postFormat} posts at ${targetAgeHours}h (clock ${nowIso}), ` +
        `${higher.label} averaged ${hiVal} ${primaryMetric} vs ${loVal} for ${lower.label} (+${diffPct}% observed difference).`;
    }

    return {
      experimentId,
      campaignId: String(exp.campaign_id),
      name: String(exp.name),
      observation: String(exp.observation),
      hypothesis: String(exp.hypothesis),
      channel,
      postFormat,
      variableName,
      groupALabel,
      groupBLabel,
      primaryMetric,
      targetAgeHours,
      minPostsPerGroup,
      evaluationNowIso: nowIso,
      lifetimeHeadline,
      lifetimeSkewWarning,
      verdict,
      verdictLabel,
      verdictExplanation,
      causationDisclaimer:
        "Observational timing comparison only — an observed difference at 48h is directional evidence, not proof that posting time alone caused the result (topic, hook, and day-of-week can still vary).",
      missingEvidenceReasons,
      groupA,
      groupB,
      posts
    };
  }

  public planNextTrialInQueue(experimentId: string): QueuePreview {
    const ev = this.evaluateExperiment(experimentId);
    return this.planner.previewNextExperimentTrial({
      experimentId: ev.experimentId,
      experimentName: ev.name,
      channel: ev.channel,
      postFormat: ev.postFormat,
      groupALabel: ev.groupALabel,
      groupBLabel: ev.groupBLabel
    });
  }
}
