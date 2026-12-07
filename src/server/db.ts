import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  SEED_CAMPAIGN,
  SEED_CHANNEL_RULES,
  SEED_EXPERIMENTS,
  SEED_POSTS,
  SEED_TAG_RULES
} from "./seedData.js";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Short(value: unknown): string {
  return crypto.createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 16);
}

export function variantPayloadHash(input: {
  channel: string;
  caption: string;
  linkUrl: string;
  mediaRef: string;
  altText: string;
}): string {
  return sha256Short({
    channel: input.channel,
    caption: input.caption,
    linkUrl: input.linkUrl,
    mediaRef: input.mediaRef,
    altText: input.altText
  });
}

export function defaultDbPath(): string {
  if (process.env.BUFFER_WORKBENCH_DB) {
    return path.resolve(process.env.BUFFER_WORKBENCH_DB);
  }
  return path.resolve(process.cwd(), "data", "workbench.sqlite3");
}

export class WorkbenchDatabase {
  public readonly dbPath: string;
  public readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? defaultDbPath();
    if (this.dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    if (this.dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.initSchema();
    this.seedIfEmpty();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS queue_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        queue_revision INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS channel_rules (
        channel TEXT PRIMARY KEY,
        daily_cap INTEGER NOT NULL,
        default_slots_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tag_rules (
        tag TEXT PRIMARY KEY,
        allowed_days_json TEXT NOT NULL,
        preferred_times_json TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS posts (
        post_id TEXT PRIMARY KEY,
        campaign_id TEXT,
        channel TEXT NOT NULL,
        title TEXT NOT NULL,
        caption TEXT NOT NULL,
        link_url TEXT NOT NULL DEFAULT '',
        media_ref TEXT NOT NULL DEFAULT '',
        alt_text TEXT NOT NULL DEFAULT '',
        tag TEXT NOT NULL,
        scheduled_date TEXT NOT NULL,
        scheduled_time TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        post_revision INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        updated_by TEXT NOT NULL DEFAULT 'seed'
      );

      CREATE TABLE IF NOT EXISTS queue_previews (
        preview_id TEXT PRIMARY KEY,
        base_queue_revision INTEGER NOT NULL,
        source TEXT NOT NULL,
        blocked_dates_json TEXT NOT NULL,
        daily_cap_overrides_json TEXT NOT NULL,
        moves_json TEXT NOT NULL,
        unresolved_json TEXT NOT NULL,
        preserved_pins_json TEXT NOT NULL,
        post_revisions_json TEXT NOT NULL,
        preview_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS preview_approvals (
        approval_id TEXT PRIMARY KEY,
        preview_id TEXT NOT NULL,
        preview_hash TEXT NOT NULL,
        base_queue_revision INTEGER NOT NULL,
        reviewer_session_id TEXT NOT NULL,
        reviewer_name TEXT NOT NULL,
        hmac_signature TEXT NOT NULL,
        created_at TEXT NOT NULL,
        consumed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS applied_batches (
        batch_id TEXT PRIMARY KEY,
        preview_id TEXT NOT NULL,
        applied_queue_revision INTEGER NOT NULL,
        previous_slots_json TEXT NOT NULL,
        post_revisions_after_apply_json TEXT NOT NULL,
        added_post_ids_json TEXT NOT NULL DEFAULT '[]',
        applied_at TEXT NOT NULL,
        undone_at TEXT
      );

      CREATE TABLE IF NOT EXISTS campaigns (
        campaign_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        launch_date TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS campaign_variants (
        variant_id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL,
        post_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        title TEXT NOT NULL,
        caption TEXT NOT NULL,
        link_url TEXT NOT NULL DEFAULT '',
        media_ref TEXT NOT NULL DEFAULT '',
        alt_text TEXT NOT NULL DEFAULT '',
        variant_version INTEGER NOT NULL DEFAULT 1,
        payload_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by TEXT NOT NULL DEFAULT 'seed',
        FOREIGN KEY (campaign_id) REFERENCES campaigns(campaign_id)
      );

      CREATE TABLE IF NOT EXISTS variant_approvals (
        approval_id TEXT PRIMARY KEY,
        variant_id TEXT NOT NULL,
        approved_version INTEGER NOT NULL,
        approved_payload_hash TEXT NOT NULL,
        approved_snapshot_json TEXT NOT NULL,
        reviewer_name TEXT NOT NULL,
        approved_at TEXT NOT NULL,
        FOREIGN KEY (variant_id) REFERENCES campaign_variants(variant_id)
      );

      CREATE TABLE IF NOT EXISTS experiments (
        experiment_id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL,
        name TEXT NOT NULL,
        observation TEXT NOT NULL,
        hypothesis TEXT NOT NULL,
        channel TEXT NOT NULL,
        post_format TEXT NOT NULL,
        variable_name TEXT NOT NULL,
        group_a_label TEXT NOT NULL,
        group_b_label TEXT NOT NULL,
        primary_metric TEXT NOT NULL,
        target_age_hours INTEGER NOT NULL,
        min_posts_per_group INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS experiment_posts (
        exp_post_id TEXT PRIMARY KEY,
        experiment_id TEXT NOT NULL,
        group_key TEXT NOT NULL,
        title TEXT NOT NULL,
        channel TEXT NOT NULL,
        post_format TEXT NOT NULL,
        published_at TEXT NOT NULL,
        time_slot_label TEXT NOT NULL,
        post_age_hours_now REAL NOT NULL,
        lifetime_impressions INTEGER NOT NULL,
        lifetime_engagements INTEGER NOT NULL,
        lifetime_clicks INTEGER NOT NULL,
        FOREIGN KEY (experiment_id) REFERENCES experiments(experiment_id)
      );

      CREATE TABLE IF NOT EXISTS metric_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        exp_post_id TEXT NOT NULL,
        age_hours INTEGER NOT NULL,
        captured_at TEXT NOT NULL,
        impressions INTEGER NOT NULL,
        engagements INTEGER NOT NULL,
        clicks INTEGER NOT NULL,
        FOREIGN KEY (exp_post_id) REFERENCES experiment_posts(exp_post_id)
      );
    `);
  }

  public seedIfEmpty(): void {
    const existing = this.db.prepare("SELECT COUNT(*) AS cnt FROM queue_state").get() as {
      cnt: number;
    };
    if (existing.cnt > 0) {
      return;
    }
    this.seedAll();
  }

  public resetToSeed(): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec(`
        DELETE FROM metric_snapshots;
        DELETE FROM experiment_posts;
        DELETE FROM experiments;
        DELETE FROM variant_approvals;
        DELETE FROM campaign_variants;
        DELETE FROM campaigns;
        DELETE FROM applied_batches;
        DELETE FROM preview_approvals;
        DELETE FROM queue_previews;
        DELETE FROM posts;
        DELETE FROM tag_rules;
        DELETE FROM channel_rules;
        DELETE FROM queue_state;
      `);
      this.seedAllInner();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private seedAll(): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.seedAllInner();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  private seedAllInner(): void {
    const now = "2026-05-18T08:00:00.000Z";
    this.db
      .prepare("INSERT INTO queue_state (id, queue_revision, updated_at) VALUES (1, 1, ?)")
      .run(now);

    const insertCh = this.db.prepare(
      "INSERT INTO channel_rules (channel, daily_cap, default_slots_json) VALUES (?, ?, ?)"
    );
    for (const rule of SEED_CHANNEL_RULES) {
      insertCh.run(rule.channel, rule.dailyCap, JSON.stringify(rule.defaultSlots));
    }

    const insertTag = this.db.prepare(
      "INSERT INTO tag_rules (tag, allowed_days_json, preferred_times_json, description) VALUES (?, ?, ?, ?)"
    );
    for (const tr of SEED_TAG_RULES) {
      insertTag.run(
        tr.tag,
        JSON.stringify(tr.allowedDays),
        JSON.stringify(tr.preferredTimes),
        tr.description
      );
    }

    const insertPost = this.db.prepare(`
      INSERT INTO posts (
        post_id, campaign_id, channel, title, caption, link_url, media_ref, alt_text,
        tag, scheduled_date, scheduled_time, pinned, post_revision, updated_at, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'launch-seed')
    `);
    for (const p of SEED_POSTS) {
      insertPost.run(
        p.postId,
        p.campaignId,
        p.channel,
        p.title,
        p.caption,
        p.linkUrl,
        p.mediaRef,
        p.altText,
        p.tag,
        p.scheduledDate,
        p.scheduledTime,
        p.pinned ? 1 : 0,
        now
      );
    }

    this.db
      .prepare(
        "INSERT INTO campaigns (campaign_id, name, description, launch_date) VALUES (?, ?, ?, ?)"
      )
      .run(
        SEED_CAMPAIGN.campaignId,
        SEED_CAMPAIGN.name,
        SEED_CAMPAIGN.description,
        SEED_CAMPAIGN.launchDate
      );

    const insertVar = this.db.prepare(`
      INSERT INTO campaign_variants (
        variant_id, campaign_id, post_id, channel, title, caption, link_url, media_ref,
        alt_text, variant_version, payload_hash, updated_at, updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'launch-seed')
    `);
    for (const p of SEED_POSTS.filter((item) => item.tag === "launch")) {
      const pHash = variantPayloadHash({
        channel: p.channel,
        caption: p.caption,
        linkUrl: p.linkUrl,
        mediaRef: p.mediaRef,
        altText: p.altText
      });
      insertVar.run(
        `var_${p.channel}_launch`,
        SEED_CAMPAIGN.campaignId,
        p.postId,
        p.channel,
        p.title,
        p.caption,
        p.linkUrl,
        p.mediaRef,
        p.altText,
        pHash,
        now
      );
    }

    const insertExp = this.db.prepare(`
      INSERT INTO experiments (
        experiment_id, campaign_id, name, observation, hypothesis, channel, post_format,
        variable_name, group_a_label, group_b_label, primary_metric, target_age_hours,
        min_posts_per_group, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertExpPost = this.db.prepare(`
      INSERT INTO experiment_posts (
        exp_post_id, experiment_id, group_key, title, channel, post_format, published_at,
        time_slot_label, post_age_hours_now, lifetime_impressions, lifetime_engagements, lifetime_clicks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertSnap = this.db.prepare(`
      INSERT INTO metric_snapshots (
        snapshot_id, exp_post_id, age_hours, captured_at, impressions, engagements, clicks
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const exp of SEED_EXPERIMENTS) {
      insertExp.run(
        exp.experimentId,
        exp.campaignId,
        exp.name,
        exp.observation,
        exp.hypothesis,
        exp.channel,
        exp.postFormat,
        exp.variableName,
        exp.groupALabel,
        exp.groupBLabel,
        exp.primaryMetric,
        exp.targetAgeHours,
        exp.minPostsPerGroup,
        now
      );
      for (const ep of exp.posts) {
        insertExpPost.run(
          ep.expPostId,
          exp.experimentId,
          ep.groupKey,
          ep.title,
          ep.channel,
          ep.postFormat,
          ep.publishedAt,
          ep.timeSlotLabel,
          ep.postAgeHoursNow,
          ep.lifetimeImpressions,
          ep.lifetimeEngagements,
          ep.lifetimeClicks
        );
        for (const snap of ep.snapshots) {
          insertSnap.run(
            `snap_${ep.expPostId}_${snap.ageHours}h`,
            ep.expPostId,
            snap.ageHours,
            snap.capturedAt,
            snap.impressions,
            snap.engagements,
            snap.clicks
          );
        }
      }
    }
  }

  public close(): void {
    this.db.close();
  }
}
