import crypto from "node:crypto";
import {
  CHANNELS,
  WEEK_DAYS,
  type AppliedBatch,
  type ApplyPreviewResult,
  type ChannelId,
  type ChannelRule,
  type PlannedMove,
  type PreservedPin,
  type PreviewApprovalGrant,
  type QueuePost,
  type QueuePreview,
  type TagRule,
  type UndoBatchResult,
  type UnresolvedPost
} from "../shared/types.js";
import { WorkbenchDatabase, sha256Short } from "./db.js";
import { ReviewerAuthAuthority } from "./reviewerAuth.js";
import { CAMPAIGN_ID } from "./seedData.js";

function nowIso(): string {
  return new Date().toISOString();
}

function rowToPost(row: Record<string, unknown>): QueuePost {
  return {
    postId: String(row.post_id),
    campaignId: row.campaign_id ? String(row.campaign_id) : null,
    channel: String(row.channel) as ChannelId,
    title: String(row.title),
    caption: String(row.caption),
    linkUrl: String(row.link_url ?? ""),
    mediaRef: String(row.media_ref ?? ""),
    altText: String(row.alt_text ?? ""),
    tag: String(row.tag),
    scheduledDate: String(row.scheduled_date),
    scheduledTime: String(row.scheduled_time),
    pinned: Number(row.pinned) === 1,
    postRevision: Number(row.post_revision),
    updatedAt: String(row.updated_at),
    updatedBy: String(row.updated_by)
  };
}

function rowToPreview(row: Record<string, unknown>): QueuePreview {
  return {
    previewId: String(row.preview_id),
    baseQueueRevision: Number(row.base_queue_revision),
    source: String(row.source) as QueuePreview["source"],
    blockedDates: JSON.parse(String(row.blocked_dates_json)) as string[],
    dailyCapOverrides: JSON.parse(String(row.daily_cap_overrides_json)) as Partial<
      Record<ChannelId, number>
    >,
    moves: JSON.parse(String(row.moves_json)) as PlannedMove[],
    unresolved: JSON.parse(String(row.unresolved_json)) as UnresolvedPost[],
    preservedPins: JSON.parse(String(row.preserved_pins_json)) as PreservedPin[],
    postRevisions: JSON.parse(String(row.post_revisions_json)) as Record<string, number>,
    previewHash: String(row.preview_hash),
    status: String(row.status) as QueuePreview["status"],
    summary: String(row.summary),
    createdAt: String(row.created_at)
  };
}

function dateLabel(date: string): string {
  const found = WEEK_DAYS.find((d) => d.date === date);
  return found ? `${found.label} ${found.shortDate}` : date;
}

export class QueuePlannerService {
  constructor(
    private readonly wb: WorkbenchDatabase,
    private readonly reviewerAuth?: ReviewerAuthAuthority
  ) {}

  public getQueueRevision(): number {
    const row = this.wb.db
      .prepare("SELECT queue_revision FROM queue_state WHERE id = 1")
      .get() as { queue_revision: number };
    return Number(row.queue_revision);
  }

  public listPosts(): QueuePost[] {
    const rows = this.wb.db
      .prepare(
        "SELECT * FROM posts ORDER BY scheduled_date ASC, scheduled_time ASC, channel ASC, post_id ASC"
      )
      .all() as Record<string, unknown>[];
    return rows.map(rowToPost);
  }

  public getPost(postId: string): QueuePost | null {
    const row = this.wb.db
      .prepare("SELECT * FROM posts WHERE post_id = ?")
      .get(postId) as Record<string, unknown> | undefined;
    return row ? rowToPost(row) : null;
  }

  public listChannelRules(): ChannelRule[] {
    const rows = this.wb.db
      .prepare("SELECT * FROM channel_rules ORDER BY channel ASC")
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      channel: String(r.channel) as ChannelId,
      dailyCap: Number(r.daily_cap),
      defaultSlots: JSON.parse(String(r.default_slots_json)) as string[]
    }));
  }

  public listTagRules(): TagRule[] {
    const rows = this.wb.db
      .prepare("SELECT * FROM tag_rules ORDER BY tag ASC")
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      tag: String(r.tag),
      allowedDays: JSON.parse(String(r.allowed_days_json)) as string[],
      preferredTimes: JSON.parse(String(r.preferred_times_json)) as string[],
      description: String(r.description)
    }));
  }

  public listPreviews(limit = 12): QueuePreview[] {
    const rows = this.wb.db
      .prepare("SELECT * FROM queue_previews ORDER BY rowid DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(rowToPreview);
  }

  public getPreview(previewId: string): QueuePreview | null {
    const row = this.wb.db
      .prepare("SELECT * FROM queue_previews WHERE preview_id = ?")
      .get(previewId) as Record<string, unknown> | undefined;
    return row ? rowToPreview(row) : null;
  }

  public listAppliedBatches(limit = 10): AppliedBatch[] {
    const rows = this.wb.db
      .prepare("SELECT * FROM applied_batches ORDER BY rowid DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => {
      const prev = JSON.parse(String(r.previous_slots_json)) as unknown[];
      const added = JSON.parse(String(r.added_post_ids_json ?? "[]")) as unknown[];
      return {
        batchId: String(r.batch_id),
        previewId: String(r.preview_id),
        appliedQueueRevision: Number(r.applied_queue_revision),
        movesCount: prev.length + added.length,
        appliedAt: String(r.applied_at),
        undoneAt: r.undone_at ? String(r.undone_at) : null
      };
    });
  }

  public getQueueState() {
    return {
      queueRevision: this.getQueueRevision(),
      posts: this.listPosts(),
      channelRules: this.listChannelRules(),
      tagRules: this.listTagRules(),
      recentPreviews: this.listPreviews(10),
      appliedBatches: this.listAppliedBatches(10)
    };
  }

  public updatePost(input: {
    postId: string;
    title?: string;
    caption?: string;
    scheduledDate?: string;
    scheduledTime?: string;
    pinned?: boolean;
    tag?: string;
    updatedBy?: string;
  }): { post: QueuePost; queueRevision: number } {
    this.wb.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.getPost(input.postId);
      if (!existing) {
        throw new Error(`Post '${input.postId}' not found.`);
      }
      const now = nowIso();
      const nextRev = existing.postRevision + 1;
      const nextQueueRev = this.getQueueRevision() + 1;

      this.wb.db
        .prepare(
          `UPDATE posts
           SET title = ?, caption = ?, scheduled_date = ?, scheduled_time = ?,
               pinned = ?, tag = ?, post_revision = ?, updated_at = ?, updated_by = ?
           WHERE post_id = ?`
        )
        .run(
          input.title ?? existing.title,
          input.caption ?? existing.caption,
          input.scheduledDate ?? existing.scheduledDate,
          input.scheduledTime ?? existing.scheduledTime,
          input.pinned !== undefined ? (input.pinned ? 1 : 0) : existing.pinned ? 1 : 0,
          input.tag ?? existing.tag,
          nextRev,
          now,
          input.updatedBy ?? "teammate",
          input.postId
        );

      this.wb.db
        .prepare("UPDATE queue_state SET queue_revision = ?, updated_at = ? WHERE id = 1")
        .run(nextQueueRev, now);

      this.wb.db.exec("COMMIT");
      const updated = this.getPost(input.postId)!;
      return { post: updated, queueRevision: nextQueueRev };
    } catch (err) {
      this.wb.db.exec("ROLLBACK");
      throw err;
    }
  }

  public updateChannelRule(channel: ChannelId, dailyCap: number): ChannelRule {
    if (!CHANNELS.includes(channel)) {
      throw new Error(`Unsupported channel '${channel}'.`);
    }
    if (!Number.isInteger(dailyCap) || dailyCap < 1 || dailyCap > 10) {
      throw new Error("dailyCap must be an integer between 1 and 10.");
    }
    this.wb.db.exec("BEGIN IMMEDIATE");
    try {
      const nextQueueRev = this.getQueueRevision() + 1;
      this.wb.db
        .prepare("UPDATE channel_rules SET daily_cap = ? WHERE channel = ?")
        .run(dailyCap, channel);
      this.wb.db
        .prepare("UPDATE queue_state SET queue_revision = ?, updated_at = ? WHERE id = 1")
        .run(nextQueueRev, nowIso());
      this.wb.db.exec("COMMIT");
      return this.listChannelRules().find((r) => r.channel === channel)!;
    } catch (err) {
      this.wb.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Shared deterministic scheduling engine used by UI, GraphQL API, and MCP server.
   */
  public previewReplan(input: {
    blockedDates: string[];
    dailyCapOverrides?: Partial<Record<ChannelId, number>>;
    source?: QueuePreview["source"];
  }): QueuePreview {
    const blockedSet = new Set(input.blockedDates);
    const baseQueueRevision = this.getQueueRevision();
    const posts = this.listPosts();
    const channelRules = this.listChannelRules();
    const tagRules = this.listTagRules();

    const chRuleMap = new Map<ChannelId, ChannelRule>(channelRules.map((r) => [r.channel, r]));
    const tagRuleMap = new Map<string, TagRule>(tagRules.map((r) => [r.tag, r]));
    const effectiveCap = (ch: ChannelId): number => {
      const override = input.dailyCapOverrides?.[ch];
      if (typeof override === "number" && Number.isInteger(override) && override >= 1) {
        return override;
      }
      return chRuleMap.get(ch)?.dailyCap ?? 2;
    };

    const occupiedTimes = new Map<string, Set<string>>();
    const occupiedCount = new Map<string, number>();
    const occKey = (ch: ChannelId, d: string) => `${ch}|${d}`;
    const reserve = (ch: ChannelId, d: string, t: string) => {
      const k = occKey(ch, d);
      occupiedCount.set(k, (occupiedCount.get(k) ?? 0) + 1);
      if (!occupiedTimes.has(k)) {
        occupiedTimes.set(k, new Set());
      }
      occupiedTimes.get(k)!.add(t);
    };

    const preservedPins: PreservedPin[] = [];
    const postRevisions: Record<string, number> = {};
    for (const p of posts) {
      postRevisions[p.postId] = p.postRevision;
    }

    for (const p of posts) {
      if (p.pinned) {
        reserve(p.channel, p.scheduledDate, p.scheduledTime);
        preservedPins.push({
          postId: p.postId,
          title: p.title,
          channel: p.channel,
          scheduledDate: p.scheduledDate,
          scheduledTime: p.scheduledTime,
          reason: blockedSet.has(p.scheduledDate)
            ? `Pinned launch anchor kept fixed on ${dateLabel(p.scheduledDate)} despite date block.`
            : `Pinned launch anchor preserved at ${dateLabel(p.scheduledDate)} ${p.scheduledTime}.`
        });
      }
    }

    const toMove: Array<{ post: QueuePost; triggerReason: string }> = [];
    for (const p of posts) {
      if (p.pinned) continue;
      const cap = effectiveCap(p.channel);
      const tagRule = tagRuleMap.get(p.tag);
      const onBlocked = blockedSet.has(p.scheduledDate);
      const outsideTagDay = tagRule ? !tagRule.allowedDays.includes(p.scheduledDate) : false;
      const currentCount = occupiedCount.get(occKey(p.channel, p.scheduledDate)) ?? 0;
      const overCap = currentCount >= cap;

      const occupied = occupiedTimes.get(occKey(p.channel, p.scheduledDate))?.has(p.scheduledTime);
      if (!onBlocked && !outsideTagDay && !overCap && !occupied) {
        reserve(p.channel, p.scheduledDate, p.scheduledTime);
      } else {
        const reasons: string[] = [];
        if (occupied) reasons.push("Another post occupies this time");
        if (onBlocked) reasons.push(`${dateLabel(p.scheduledDate)} is blocked`);
        if (outsideTagDay) reasons.push(`tag '${p.tag}' disallows ${dateLabel(p.scheduledDate)}`);
        if (overCap) {
          reasons.push(
            `${p.channel} daily cap (${cap}/day) already reached on ${dateLabel(p.scheduledDate)}`
          );
        }
        toMove.push({ post: p, triggerReason: reasons.join("; ") });
      }
    }

    const moves: PlannedMove[] = [];
    const unresolved: UnresolvedPost[] = [];
    const allDates = WEEK_DAYS.map((d) => d.date);

    for (const item of toMove) {
      const p = item.post;
      const cap = effectiveCap(p.channel);
      const tagRule = tagRuleMap.get(p.tag);
      const allowedDates = tagRule ? tagRule.allowedDays : allDates;
      const preferredTimes = [
        ...(tagRule?.preferredTimes ?? []),
        ...(chRuleMap.get(p.channel)?.defaultSlots ?? ["09:00", "15:00"]),
        "11:00",
        "13:00",
        "17:00",
        "16:30"
      ];

      const origIdx = allDates.indexOf(p.scheduledDate as (typeof allDates)[number]);
      const orderedDates = [...allDates].sort((a, b) => {
        const ia = allDates.indexOf(a);
        const ib = allDates.indexOf(b);
        const aAfter = ia >= origIdx ? 0 : 1;
        const bAfter = ib >= origIdx ? 0 : 1;
        if (aAfter !== bAfter) return aAfter - bAfter;
        return Math.abs(ia - origIdx) - Math.abs(ib - origIdx);
      });

      let chosen: { date: string; time: string } | null = null;
      const rejections: string[] = [];

      for (const d of orderedDates) {
        if (!allowedDates.includes(d)) {
          continue;
        }
        if (blockedSet.has(d)) {
          rejections.push(`${dateLabel(d)} is blocked`);
          continue;
        }
        const used = occupiedCount.get(occKey(p.channel, d)) ?? 0;
        if (used >= cap) {
          rejections.push(`${dateLabel(d)} at ${p.channel} daily cap (${used}/${cap})`);
          continue;
        }
        const usedTimes = occupiedTimes.get(occKey(p.channel, d)) ?? new Set<string>();
        const freeTime = preferredTimes.find((t) => !usedTimes.has(t));
        if (!freeTime) {
          rejections.push(dateLabel(d) + " has no open time slots");
          continue;
        }
        chosen = { date: d, time: freeTime };
        break;
      }

      if (chosen) {
        reserve(p.channel, chosen.date, chosen.time);
        const newUsed = occupiedCount.get(occKey(p.channel, chosen.date)) ?? 1;
        moves.push({
          postId: p.postId,
          title: p.title,
          channel: p.channel,
          tag: p.tag,
          action: "MOVE",
          fromDate: p.scheduledDate,
          fromTime: p.scheduledTime,
          toDate: chosen.date,
          toTime: chosen.time,
          reason: `${item.triggerReason} -> moved to ${dateLabel(chosen.date)} ${chosen.time} (satisfies tag '${p.tag}' rule & ${p.channel} cap ${newUsed}/${cap}).`,
          expectedPostRevision: p.postRevision
        });
      } else {
        const allowedList = allowedDates.map(dateLabel).join(", ");
        unresolved.push({
          postId: p.postId,
          title: p.title,
          channel: p.channel,
          tag: p.tag,
          currentDate: p.scheduledDate,
          currentTime: p.scheduledTime,
          reason: `Cannot schedule without breaking rules. Allowed days for tag '${p.tag}' (${allowedList}) are unavailable: ${rejections.join("; ") || "no eligible slots"}.`,
          violatedConstraints:
            rejections.length > 0 ? rejections : [`No allowed days for tag '${p.tag}'`]
        });
      }
    }

    const previewId = `prev_${crypto.randomBytes(5).toString("hex")}`;
    const previewHash = sha256Short({
      baseQueueRevision,
      blockedDates: [...blockedSet].sort(),
      dailyCapOverrides: input.dailyCapOverrides ?? {},
      moves,
      unresolved,
      postRevisions
    });
    const summary =
      unresolved.length > 0
        ? `${moves.length} move(s) planned, ${unresolved.length} unresolved conflict(s) kept out of violation, ${preservedPins.length} pinned post(s) fixed.`
        : moves.length > 0
          ? `${moves.length} post(s) safely replanned across ${new Set(moves.map((m) => m.channel)).size} channel(s); ${preservedPins.length} pinned launch post(s) preserved.`
          : `All posts already satisfy active rules (${preservedPins.length} pinned launch post(s) preserved).`;

    const createdAt = nowIso();
    this.wb.db
      .prepare(
        `INSERT INTO queue_previews (
          preview_id, base_queue_revision, source, blocked_dates_json, daily_cap_overrides_json,
          moves_json, unresolved_json, preserved_pins_json, post_revisions_json, preview_hash,
          status, summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
      )
      .run(
        previewId,
        baseQueueRevision,
        input.source ?? "ui",
        JSON.stringify([...blockedSet].sort()),
        JSON.stringify(input.dailyCapOverrides ?? {}),
        JSON.stringify(moves),
        JSON.stringify(unresolved),
        JSON.stringify(preservedPins),
        JSON.stringify(postRevisions),
        previewHash,
        summary,
        createdAt
      );

    return this.getPreview(previewId)!;
  }

  public previewNextExperimentTrial(input: {
    experimentId: string;
    experimentName: string;
    channel: ChannelId;
    postFormat: string;
    groupALabel: string;
    groupBLabel: string;
  }): QueuePreview {
    const baseQueueRevision = this.getQueueRevision();
    const posts = this.listPosts();
    const channelRules = this.listChannelRules();
    const tagRules = this.listTagRules();
    const chRule = channelRules.find((r) => r.channel === input.channel);
    const trialTagRule = tagRules.find((r) => r.tag === "experiment-trial");
    const cap = chRule?.dailyCap ?? 2;

    const occupiedCount = new Map<string, number>();
    const occupiedTimes = new Map<string, Set<string>>();
    const postRevisions: Record<string, number> = {};
    const preservedPins: PreservedPin[] = [];

    for (const p of posts) {
      postRevisions[p.postId] = p.postRevision;
      if (p.pinned) {
        preservedPins.push({
          postId: p.postId,
          title: p.title,
          channel: p.channel,
          scheduledDate: p.scheduledDate,
          scheduledTime: p.scheduledTime,
          reason: `Pinned launch anchor preserved at ${dateLabel(p.scheduledDate)} ${p.scheduledTime}.`
        });
      }
      if (p.channel === input.channel) {
        occupiedCount.set(p.scheduledDate, (occupiedCount.get(p.scheduledDate) ?? 0) + 1);
        if (!occupiedTimes.has(p.scheduledDate)) {
          occupiedTimes.set(p.scheduledDate, new Set());
        }
        occupiedTimes.get(p.scheduledDate)!.add(p.scheduledTime);
      }
    }

    const candidateDays = trialTagRule?.allowedDays ?? ["2026-05-21", "2026-05-22"];
    const trialSpecs = [
      {
        suffix: "a",
        preferredTime: "09:00",
        groupLabel: input.groupALabel,
        title: `Trial Post (Morning 09:00) — Notes 2.0 ${input.postFormat}`
      },
      {
        suffix: "b",
        preferredTime: "15:00",
        groupLabel: input.groupBLabel,
        title: `Trial Post (Afternoon 15:00) — Notes 2.0 ${input.postFormat}`
      }
    ];

    const moves: PlannedMove[] = [];
    const unresolved: UnresolvedPost[] = [];

    for (const spec of trialSpecs) {
      const postId = `post_trial_${spec.suffix}_${crypto.randomBytes(3).toString("hex")}`;
      let placed: { date: string; time: string } | null = null;
      for (const d of candidateDays) {
        const used = occupiedCount.get(d) ?? 0;
        const times = occupiedTimes.get(d) ?? new Set<string>();
        if (used < cap && !times.has(spec.preferredTime)) {
          placed = { date: d, time: spec.preferredTime };
          occupiedCount.set(d, used + 1);
          times.add(spec.preferredTime);
          occupiedTimes.set(d, times);
          break;
        }
      }

      if (placed) {
        moves.push({
          postId,
          title: spec.title,
          channel: input.channel,
          tag: "experiment-trial",
          action: "ADD_TRIAL",
          fromDate: null,
          fromTime: null,
          toDate: placed.date,
          toTime: placed.time,
          reason: `Scheduled comparable ${input.postFormat} trial for ${spec.groupLabel} (${input.experimentId}) respecting ${input.channel} daily cap (${occupiedCount.get(placed.date)}/${cap}).`,
          expectedPostRevision: 0,
          draftPost: {
            title: spec.title,
            caption: `[Experiment Trial · ${spec.groupLabel}] Comparable ${input.postFormat} for ${input.experimentName}. Measure at 48h post age before deciding.`,
            linkUrl: "https://buffer.example/blog/notes-2-launch",
            mediaRef: `notes-2-trial-${spec.suffix}-carousel.png`,
            altText: `Comparable ${input.postFormat} asset for ${spec.groupLabel} timing trial.`,
            tag: "experiment-trial"
          }
        });
      } else {
        unresolved.push({
          postId,
          title: spec.title,
          channel: input.channel,
          tag: "experiment-trial",
          currentDate: null,
          currentTime: null,
          reason: `Could not fit ${spec.groupLabel} trial slot (${spec.preferredTime}) on ${candidateDays.map(dateLabel).join(", ")} without exceeding ${input.channel} daily cap (${cap}/day).`,
          violatedConstraints: [`${input.channel} daily cap ${cap}/day full on trial days`]
        });
      }
    }

    const previewId = `prev_trial_${crypto.randomBytes(4).toString("hex")}`;
    const previewHash = sha256Short({
      baseQueueRevision,
      experimentId: input.experimentId,
      moves,
      unresolved,
      postRevisions
    });
    const summary = `Experiment trial preview for '${input.experimentName}': ${moves.length} comparable ${input.channel} ${input.postFormat} trial post(s) ready for human review before applying.`;
    const createdAt = nowIso();

    this.wb.db
      .prepare(
        `INSERT INTO queue_previews (
          preview_id, base_queue_revision, source, blocked_dates_json, daily_cap_overrides_json,
          moves_json, unresolved_json, preserved_pins_json, post_revisions_json, preview_hash,
          status, summary, created_at
        ) VALUES (?, ?, 'experiment', '[]', '{}', ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
      )
      .run(
        previewId,
        baseQueueRevision,
        JSON.stringify(moves),
        JSON.stringify(unresolved),
        JSON.stringify(preservedPins),
        JSON.stringify(postRevisions),
        previewHash,
        summary,
        createdAt
      );

    return this.getPreview(previewId)!;
  }

  /**
   * Reviewer-only server approval minting: binds a single-use HMAC-signed grant to the exact
   * previewId, previewHash, baseQueueRevision, and authenticated reviewerSessionId.
   */
  public grantPreviewApproval(input: {
    previewId: string;
    expectedPreviewHash: string;
    expectedBaseQueueRevision: number;
    reviewerSessionId: string;
    reviewerName: string;
  }): {
    ok: boolean;
    errorCode: string | null;
    message: string;
    grant: PreviewApprovalGrant | null;
    conflicts: ApplyPreviewResult["conflicts"];
  } {
    if (!this.reviewerAuth) {
      return {
        ok: false,
        errorCode: "REVIEWER_AUTH_UNAVAILABLE",
        message: "Reviewer approval authority is only available in the authenticated web server.",
        grant: null,
        conflicts: []
      };
    }

    this.wb.db.exec("BEGIN IMMEDIATE");
    try {
      const preview = this.getPreview(input.previewId);
      if (!preview) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "PREVIEW_NOT_FOUND",
          message: `Preview '${input.previewId}' does not exist.`,
          grant: null,
          conflicts: []
        };
      }
      if (preview.status !== "PENDING") {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "PREVIEW_NOT_PENDING",
          message: `Preview '${input.previewId}' is in status '${preview.status}' and cannot be approved.`,
          grant: null,
          conflicts: []
        };
      }
      if (preview.previewHash !== input.expectedPreviewHash) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "PREVIEW_HASH_MISMATCH",
          message: `Expected preview hash '${input.expectedPreviewHash}' does not match '${preview.previewHash}'.`,
          grant: null,
          conflicts: []
        };
      }
      const currentQueueRev = this.getQueueRevision();
      const conflicts: ApplyPreviewResult["conflicts"] = [];
      for (const [postId, expectedRev] of Object.entries(preview.postRevisions)) {
        const current = this.getPost(postId);
        if (!current) {
          conflicts.push({
            postId,
            title: postId,
            expectedRevision: expectedRev,
            currentRevision: -1,
            updatedBy: "unknown",
            detail: "Post was deleted after preview was generated."
          });
        } else if (current.postRevision !== expectedRev) {
          conflicts.push({
            postId: current.postId,
            title: current.title,
            expectedRevision: expectedRev,
            currentRevision: current.postRevision,
            updatedBy: current.updatedBy,
            detail: `Edited by ${current.updatedBy} (post rev ${expectedRev} -> ${current.postRevision}; now at ${dateLabel(current.scheduledDate)} ${current.scheduledTime}).`
          });
        }
      }
      if (
        preview.baseQueueRevision !== input.expectedBaseQueueRevision ||
        currentQueueRev !== preview.baseQueueRevision ||
        conflicts.length > 0
      ) {
        this.wb.db
          .prepare("UPDATE queue_previews SET status = 'STALE' WHERE preview_id = ?")
          .run(preview.previewId);
        this.wb.db.exec("COMMIT");
        return {
          ok: false,
          errorCode: "STALE_PREVIEW",
          message: `Stale preview rejected (computed at queue rev #${preview.baseQueueRevision}, current queue is rev #${currentQueueRev}). Zero posts were modified — refresh the preview to include teammate edits.`,
          grant: null,
          conflicts
        };
      }

      const approvalId = `apg_${crypto.randomBytes(6).toString("hex")}`;
      const createdAt = nowIso();
      const hmacSignature = this.reviewerAuth.signApprovalGrant({
        approvalId,
        previewId: preview.previewId,
        previewHash: preview.previewHash,
        baseQueueRevision: preview.baseQueueRevision,
        reviewerSessionId: input.reviewerSessionId,
        reviewerName: input.reviewerName
      });

      this.wb.db
        .prepare(
          `INSERT INTO preview_approvals (
            approval_id, preview_id, preview_hash, base_queue_revision,
            reviewer_session_id, reviewer_name, hmac_signature, created_at, consumed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(
          approvalId,
          preview.previewId,
          preview.previewHash,
          preview.baseQueueRevision,
          input.reviewerSessionId,
          input.reviewerName,
          hmacSignature,
          createdAt
        );

      this.wb.db.exec("COMMIT");
      return {
        ok: true,
        errorCode: null,
        message: `Reviewer approval grant '${approvalId}' issued for ${preview.previewId} (rev #${preview.baseQueueRevision}, hash ${preview.previewHash}).`,
        grant: {
          approvalId,
          previewId: preview.previewId,
          previewHash: preview.previewHash,
          baseQueueRevision: preview.baseQueueRevision,
          reviewerName: input.reviewerName,
          createdAt,
          consumedAt: null
        },
        conflicts: []
      };
    } catch (err) {
      this.wb.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Server-enforced Apply boundary: verifies a server-owned, HMAC-signed, single-use
   * reviewer approval grant bound to previewId, previewHash, baseQueueRevision, and
   * the authenticated reviewer session — consuming it atomically inside the Apply transaction.
   */
  public applyPreview(input: {
    previewId: string;
    approvalId: string | null | undefined;
    reviewerSessionId: string | null | undefined;
  }): ApplyPreviewResult {
    if (!this.reviewerAuth) {
      return {
        ok: false,
        errorCode: "APPROVAL_REQUIRED",
        message:
          "Apply requires an authenticated reviewer approval grant from the workbench server.",
        newQueueRevision: null,
        batch: null,
        conflicts: []
      };
    }

    if (!input.reviewerSessionId) {
      return {
        ok: false,
        errorCode: "UNAUTHORIZED_REVIEWER",
        message:
          "Apply rejected: caller does not hold an authenticated browser reviewer session.",
        newQueueRevision: null,
        batch: null,
        conflicts: []
      };
    }

    if (!input.approvalId || !input.approvalId.trim()) {
      return {
        ok: false,
        errorCode: "APPROVAL_REQUIRED",
        message:
          "Apply rejected: a server-issued single-use reviewer approval grant is required.",
        newQueueRevision: null,
        batch: null,
        conflicts: []
      };
    }

    this.wb.db.exec("BEGIN IMMEDIATE");
    try {
      const approval = this.wb.db
        .prepare("SELECT * FROM preview_approvals WHERE approval_id = ?")
        .get(input.approvalId) as Record<string, unknown> | undefined;

      if (!approval) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "INVALID_APPROVAL",
          message: `Approval grant '${input.approvalId}' was not issued by this server.`,
          newQueueRevision: null,
          batch: null,
          conflicts: []
        };
      }

      const sigValid = this.reviewerAuth.verifyApprovalGrant(
        {
          approvalId: String(approval.approval_id),
          previewId: String(approval.preview_id),
          previewHash: String(approval.preview_hash),
          baseQueueRevision: Number(approval.base_queue_revision),
          reviewerSessionId: String(approval.reviewer_session_id),
          reviewerName: String(approval.reviewer_name)
        },
        String(approval.hmac_signature)
      );
      if (!sigValid) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "INVALID_APPROVAL",
          message: "Approval grant signature failed server HMAC verification.",
          newQueueRevision: null,
          batch: null,
          conflicts: []
        };
      }

      if (String(approval.reviewer_session_id) !== input.reviewerSessionId) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "UNAUTHORIZED_REVIEWER",
          message: "Approval grant belongs to a different reviewer session.",
          newQueueRevision: null,
          batch: null,
          conflicts: []
        };
      }

      if (approval.consumed_at) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "APPROVAL_ALREADY_USED",
          message: `Approval grant '${input.approvalId}' was already consumed at ${String(approval.consumed_at)} and cannot be reused.`,
          newQueueRevision: null,
          batch: null,
          conflicts: []
        };
      }

      const preview = this.getPreview(input.previewId);
      if (!preview) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "PREVIEW_NOT_FOUND",
          message: `Preview '${input.previewId}' does not exist.`,
          newQueueRevision: null,
          batch: null,
          conflicts: []
        };
      }

      if (
        String(approval.preview_id) !== preview.previewId ||
        String(approval.preview_hash) !== preview.previewHash ||
        Number(approval.base_queue_revision) !== preview.baseQueueRevision
      ) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "STALE_APPROVAL",
          message:
            "Approval grant does not match this preview's ID, hash, and base queue revision.",
          newQueueRevision: null,
          batch: null,
          conflicts: []
        };
      }

      if (preview.status === "APPLIED") {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "ALREADY_APPLIED",
          message: `Preview '${input.previewId}' was already applied.`,
          newQueueRevision: null,
          batch: null,
          conflicts: []
        };
      }

      const currentQueueRev = this.getQueueRevision();
      const conflicts: ApplyPreviewResult["conflicts"] = [];

      for (const [postId, expectedRev] of Object.entries(preview.postRevisions)) {
        const current = this.getPost(postId);
        if (!current) {
          conflicts.push({
            postId,
            title: postId,
            expectedRevision: expectedRev,
            currentRevision: -1,
            updatedBy: "unknown",
            detail: "Post was deleted after preview was generated."
          });
        } else if (current.postRevision !== expectedRev) {
          conflicts.push({
            postId: current.postId,
            title: current.title,
            expectedRevision: expectedRev,
            currentRevision: current.postRevision,
            updatedBy: current.updatedBy,
            detail: `Edited by ${current.updatedBy} (post rev ${expectedRev} -> ${current.postRevision}; now at ${dateLabel(current.scheduledDate)} ${current.scheduledTime}).`
          });
        }
      }

      if (currentQueueRev !== preview.baseQueueRevision || conflicts.length > 0) {
        this.wb.db
          .prepare("UPDATE queue_previews SET status = 'STALE' WHERE preview_id = ?")
          .run(preview.previewId);
        this.wb.db.exec("COMMIT");
        return {
          ok: false,
          errorCode: "STALE_PREVIEW",
          message: `Stale preview rejected (computed at queue rev #${preview.baseQueueRevision}, current queue is rev #${currentQueueRev}). Zero posts were modified — refresh the preview to include teammate edits.`,
          newQueueRevision: null,
          batch: null,
          conflicts
        };
      }

      const now = nowIso();
      // Consume the single-use approval atomically inside the exact same transaction as Apply
      const consumed = this.wb.db
        .prepare(
          "UPDATE preview_approvals SET consumed_at = ? WHERE approval_id = ? AND consumed_at IS NULL"
        )
        .run(now, input.approvalId);
      if (consumed.changes !== 1) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "APPROVAL_ALREADY_USED",
          message: `Approval grant '${input.approvalId}' was already consumed.`,
          newQueueRevision: null,
          batch: null,
          conflicts: []
        };
      }

      const actor = String(approval.reviewer_name);
      const previousSlots: Array<{
        postId: string;
        fromDate: string;
        fromTime: string;
      }> = [];
      const postRevisionsAfterApply: Record<string, number> = {};
      const addedPostIds: string[] = [];

      for (const move of preview.moves) {
        if (move.action === "MOVE") {
          const current = this.getPost(move.postId)!;
          const nextPostRev = current.postRevision + 1;
          previousSlots.push({
            postId: current.postId,
            fromDate: current.scheduledDate,
            fromTime: current.scheduledTime
          });
          this.wb.db
            .prepare(
              `UPDATE posts
               SET scheduled_date = ?, scheduled_time = ?, post_revision = ?, updated_at = ?, updated_by = ?
               WHERE post_id = ?`
            )
            .run(move.toDate, move.toTime, nextPostRev, now, actor, current.postId);
          postRevisionsAfterApply[current.postId] = nextPostRev;
        } else if (move.action === "ADD_TRIAL" && move.draftPost) {
          this.wb.db
            .prepare(
              `INSERT INTO posts (
                post_id, campaign_id, channel, title, caption, link_url, media_ref, alt_text,
                tag, scheduled_date, scheduled_time, pinned, post_revision, updated_at, updated_by
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`
            )
            .run(
              move.postId,
              CAMPAIGN_ID,
              move.channel,
              move.draftPost.title,
              move.draftPost.caption,
              move.draftPost.linkUrl,
              move.draftPost.mediaRef,
              move.draftPost.altText,
              move.draftPost.tag,
              move.toDate,
              move.toTime,
              now,
              actor
            );
          addedPostIds.push(move.postId);
          postRevisionsAfterApply[move.postId] = 1;
        }
      }

      const newQueueRevision = currentQueueRev + 1;
      this.wb.db
        .prepare("UPDATE queue_state SET queue_revision = ?, updated_at = ? WHERE id = 1")
        .run(newQueueRevision, now);
      this.wb.db
        .prepare("UPDATE queue_previews SET status = 'APPLIED' WHERE preview_id = ?")
        .run(preview.previewId);

      const batchId = `batch_${crypto.randomBytes(5).toString("hex")}`;
      this.wb.db
        .prepare(
          `INSERT INTO applied_batches (
            batch_id, preview_id, applied_queue_revision, previous_slots_json,
            post_revisions_after_apply_json, added_post_ids_json, applied_at, undone_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(
          batchId,
          preview.previewId,
          newQueueRevision,
          JSON.stringify(previousSlots),
          JSON.stringify(postRevisionsAfterApply),
          JSON.stringify(addedPostIds),
          now
        );

      this.wb.db.exec("COMMIT");

      return {
        ok: true,
        errorCode: null,
        message: `Applied ${preview.moves.length} change(s) atomically at queue rev #${newQueueRevision} (consumed approval ${input.approvalId}).`,
        newQueueRevision,
        batch: {
          batchId,
          previewId: preview.previewId,
          appliedQueueRevision: newQueueRevision,
          movesCount: preview.moves.length,
          appliedAt: now,
          undoneAt: null
        },
        conflicts: []
      };
    } catch (err) {
      this.wb.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Conflict-safe Undo inside one SQLite transaction:
   * 1. Preserves any post edited by a teammate after Apply.
   * 2. Validates every restoration against live slot occupancy AND the channel's persisted daily cap
   *    so Undo never double-books an occupied slot or breaches daily caps.
   */
  public undoAppliedBatch(batchId: string): UndoBatchResult {
    this.wb.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.wb.db
        .prepare("SELECT * FROM applied_batches WHERE batch_id = ?")
        .get(batchId) as Record<string, unknown> | undefined;
      if (!row) {
        this.wb.db.exec("ROLLBACK");
        throw new Error(`Applied batch '${batchId}' not found.`);
      }
      if (row.undone_at) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          partial: false,
          message: `Batch '${batchId}' was already undone.`,
          newQueueRevision: this.getQueueRevision(),
          restoredPostIds: [],
          conflicts: []
        };
      }

      const previousSlots = JSON.parse(String(row.previous_slots_json)) as Array<{
        postId: string;
        fromDate: string;
        fromTime: string;
      }>;
      const expectedAfter = JSON.parse(String(row.post_revisions_after_apply_json)) as Record<
        string,
        number
      >;
      const addedPostIds = JSON.parse(String(row.added_post_ids_json ?? "[]")) as string[];

      const channelCaps = new Map<ChannelId, number>(
        this.listChannelRules().map((r) => [r.channel, r.dailyCap])
      );

      // Build live occupancy maps across ALL current posts in SQLite
      const allPosts = this.listPosts();
      const postById = new Map<string, QueuePost>(allPosts.map((p) => [p.postId, p]));
      const slotKey = (ch: ChannelId, d: string, t: string) => `${ch}|${d}|${t}`;
      const dayKey = (ch: ChannelId, d: string) => `${ch}|${d}`;

      const slotOccupant = new Map<string, QueuePost>();
      const dayCount = new Map<string, number>();
      for (const p of allPosts) {
        slotOccupant.set(slotKey(p.channel, p.scheduledDate, p.scheduledTime), p);
        const dk = dayKey(p.channel, p.scheduledDate);
        dayCount.set(dk, (dayCount.get(dk) ?? 0) + 1);
      }

      const restoredPostIds: string[] = [];
      const conflicts: UndoBatchResult["conflicts"] = [];
      const now = nowIso();

      // 1. Remove unedited added trial posts first (frees their slots/daily counts)
      for (const addedId of addedPostIds) {
        const current = postById.get(addedId);
        if (!current) continue;
        const expectedRev = expectedAfter[addedId];
        if (current.postRevision !== expectedRev) {
          conflicts.push({
            postId: current.postId,
            title: current.title,
            reason: `Trial post was edited after Apply (rev ${expectedRev} -> ${current.postRevision}). Kept post intact.`,
            updatedBy: current.updatedBy
          });
          continue;
        }
        this.wb.db.prepare("DELETE FROM posts WHERE post_id = ?").run(addedId);
        slotOccupant.delete(slotKey(current.channel, current.scheduledDate, current.scheduledTime));
        const dk = dayKey(current.channel, current.scheduledDate);
        dayCount.set(dk, Math.max(0, (dayCount.get(dk) ?? 1) - 1));
        postById.delete(addedId);
        restoredPostIds.push(addedId);
      }

      // 2. Filter moved posts for post-Apply edits first
      type PendingRestore = {
        post: QueuePost;
        fromDate: string;
        fromTime: string;
      };
      const pending: PendingRestore[] = [];
      for (const slot of previousSlots) {
        const current = postById.get(slot.postId);
        if (!current) continue;
        const expectedRev = expectedAfter[slot.postId];
        if (current.postRevision !== expectedRev) {
          conflicts.push({
            postId: current.postId,
            title: current.title,
            reason: `Teammate edited this post after Apply (rev ${expectedRev} -> ${current.postRevision}). Preserved their changes instead of overwriting.`,
            updatedBy: current.updatedBy
          });
          continue;
        }
        pending.push({ post: current, fromDate: slot.fromDate, fromTime: slot.fromTime });
      }

      // 3. Fixed-point restore loop: validates BOTH exact slot occupancy AND persisted daily cap
      let progressed = true;
      let remaining = pending;
      while (progressed && remaining.length > 0) {
        progressed = false;
        const nextRemaining: PendingRestore[] = [];
        for (const item of remaining) {
          const p = item.post;
          const targetSlotK = slotKey(p.channel, item.fromDate, item.fromTime);
          const occupant = slotOccupant.get(targetSlotK);
          const slotBlocked = occupant !== undefined && occupant.postId !== p.postId;

          const cap = channelCaps.get(p.channel) ?? 2;
          const targetDayK = dayKey(p.channel, item.fromDate);
          const currentTargetDayCount = dayCount.get(targetDayK) ?? 0;
          const sameDay = p.scheduledDate === item.fromDate;
          const capBlocked = !sameDay && currentTargetDayCount >= cap;

          if (slotBlocked || capBlocked) {
            nextRemaining.push(item);
            continue;
          }

          // Safe to restore! Update SQLite + live occupancy maps immediately.
          this.wb.db
            .prepare(
              `UPDATE posts
               SET scheduled_date = ?, scheduled_time = ?, post_revision = ?, updated_at = ?, updated_by = 'queue-planner-undo'
               WHERE post_id = ?`
            )
            .run(item.fromDate, item.fromTime, p.postRevision + 1, now, p.postId);

          slotOccupant.delete(slotKey(p.channel, p.scheduledDate, p.scheduledTime));
          const oldDayK = dayKey(p.channel, p.scheduledDate);
          dayCount.set(oldDayK, Math.max(0, (dayCount.get(oldDayK) ?? 1) - 1));

          const restoredPost: QueuePost = {
            ...p,
            scheduledDate: item.fromDate,
            scheduledTime: item.fromTime,
            postRevision: p.postRevision + 1,
            updatedBy: "queue-planner-undo"
          };
          slotOccupant.set(targetSlotK, restoredPost);
          dayCount.set(targetDayK, (dayCount.get(targetDayK) ?? 0) + 1);
          postById.set(p.postId, restoredPost);
          restoredPostIds.push(p.postId);
          progressed = true;
        }
        remaining = nextRemaining;
      }

      // 4. Any remaining pending posts could not be safely restored -> preserve BOTH posts & report exact conflict!
      for (const item of remaining) {
        const p = item.post;
        const occupant = slotOccupant.get(slotKey(p.channel, item.fromDate, item.fromTime));
        if (occupant && occupant.postId !== p.postId) {
          conflicts.push({
            postId: p.postId,
            title: p.title,
            reason: `Cannot restore to ${dateLabel(item.fromDate)} ${item.fromTime}: slot is now occupied by '${occupant.title}' (${occupant.postId}). Preserved both posts to prevent double-booking.`,
            updatedBy: occupant.updatedBy
          });
        } else {
          const cap = channelCaps.get(p.channel) ?? 2;
          const used = dayCount.get(dayKey(p.channel, item.fromDate)) ?? 0;
          conflicts.push({
            postId: p.postId,
            title: p.title,
            reason: `Cannot restore to ${dateLabel(item.fromDate)}: restoring would exceed ${p.channel} persisted daily cap (${used}/${cap}). Preserved both posts.`,
            updatedBy: "daily-cap-guard"
          });
        }
      }

      const currentRev = this.getQueueRevision();
      const newQueueRevision = restoredPostIds.length > 0 ? currentRev + 1 : currentRev;
      if (restoredPostIds.length > 0) {
        this.wb.db
          .prepare("UPDATE queue_state SET queue_revision = ?, updated_at = ? WHERE id = 1")
          .run(newQueueRevision, now);
      }
      this.wb.db
        .prepare("UPDATE applied_batches SET undone_at = ? WHERE batch_id = ?")
        .run(now, batchId);
      this.wb.db
        .prepare("UPDATE queue_previews SET status = 'UNDONE' WHERE preview_id = ?")
        .run(String(row.preview_id));

      this.wb.db.exec("COMMIT");

      const partial = conflicts.length > 0;
      const message = partial
        ? `Restored ${restoredPostIds.length} eligible post(s); preserved ${conflicts.length} conflicting post(s) without overwriting or double-booking.`
        : `Undo complete: restored ${restoredPostIds.length} post(s) cleanly to their pre-Apply slots (queue rev #${newQueueRevision}).`;

      return {
        ok: true,
        partial,
        message,
        newQueueRevision,
        restoredPostIds,
        conflicts
      };
    } catch (err) {
      this.wb.db.exec("ROLLBACK");
      throw err;
    }
  }
}
