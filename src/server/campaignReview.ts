import crypto from "node:crypto";
import type {
  ApproveVariantResult,
  CampaignPackage,
  CampaignVariantReview,
  ChannelId,
  VariantDiffEntry
} from "../shared/types.js";
import { WorkbenchDatabase, variantPayloadHash } from "./db.js";
import { runChannelPreflight } from "./preflight.js";
import { CAMPAIGN_ID } from "./seedData.js";

interface SnapshotPayload {
  caption: string;
  linkUrl: string;
  mediaRef: string;
  altText: string;
}

function computeDiffs(approved: SnapshotPayload, current: SnapshotPayload): VariantDiffEntry[] {
  const fields: Array<{ key: keyof SnapshotPayload; label: string }> = [
    { key: "caption", label: "Caption" },
    { key: "linkUrl", label: "Destination Link" },
    { key: "mediaRef", label: "Media Asset" },
    { key: "altText", label: "Alt Text" }
  ];
  const diffs: VariantDiffEntry[] = [];
  for (const f of fields) {
    if (approved[f.key] !== current[f.key]) {
      diffs.push({
        field: f.key,
        label: f.label,
        before: approved[f.key],
        after: current[f.key]
      });
    }
  }
  return diffs;
}

export class CampaignReviewService {
  constructor(private readonly wb: WorkbenchDatabase) {}

  private buildVariantReview(row: Record<string, unknown>): CampaignVariantReview {
    const variantId = String(row.variant_id);
    const channel = String(row.channel) as ChannelId;
    const caption = String(row.caption);
    const linkUrl = String(row.link_url ?? "");
    const mediaRef = String(row.media_ref ?? "");
    const altText = String(row.alt_text ?? "");
    const variantVersion = Number(row.variant_version);
    const payloadHash = String(row.payload_hash);

    const latestApproval = this.wb.db
      .prepare(
        "SELECT * FROM variant_approvals WHERE variant_id = ? ORDER BY rowid DESC LIMIT 1"
      )
      .get(variantId) as Record<string, unknown> | undefined;

    let approvalStatus: CampaignVariantReview["approvalStatus"] = "PENDING_REVIEW";
    let approvedVersion: number | null = null;
    let approvedPayloadHash: string | null = null;
    let approvedBy: string | null = null;
    let approvedAt: string | null = null;
    let diffsSinceApproval: VariantDiffEntry[] = [];

    if (latestApproval) {
      approvedVersion = Number(latestApproval.approved_version);
      approvedPayloadHash = String(latestApproval.approved_payload_hash);
      approvedBy = String(latestApproval.reviewer_name);
      approvedAt = String(latestApproval.approved_at);

      if (approvedPayloadHash === payloadHash && approvedVersion === variantVersion) {
        approvalStatus = "APPROVED";
      } else {
        approvalStatus = "NEEDS_REAPPROVAL";
        const approvedSnap = JSON.parse(
          String(latestApproval.approved_snapshot_json)
        ) as SnapshotPayload;
        diffsSinceApproval = computeDiffs(approvedSnap, {
          caption,
          linkUrl,
          mediaRef,
          altText
        });
      }
    }

    const preflightFindings = runChannelPreflight({
      channel,
      caption,
      linkUrl,
      mediaRef,
      altText
    });

    return {
      variantId,
      campaignId: String(row.campaign_id),
      postId: String(row.post_id),
      channel,
      title: String(row.title),
      caption,
      linkUrl,
      mediaRef,
      altText,
      variantVersion,
      payloadHash,
      updatedAt: String(row.updated_at),
      updatedBy: String(row.updated_by),
      approvalStatus,
      approvedVersion,
      approvedPayloadHash,
      approvedBy,
      approvedAt,
      diffsSinceApproval,
      preflightFindings,
      hasBlockers: preflightFindings.some((f) => f.severity === "blocker")
    };
  }

  public getCampaignPackage(campaignId = CAMPAIGN_ID): CampaignPackage {
    const camp = this.wb.db
      .prepare("SELECT * FROM campaigns WHERE campaign_id = ?")
      .get(campaignId) as Record<string, unknown> | undefined;
    if (!camp) {
      throw new Error(`Campaign '${campaignId}' not found.`);
    }

    const rows = this.wb.db
      .prepare(
        `SELECT * FROM campaign_variants
         WHERE campaign_id = ?
         ORDER BY CASE channel WHEN 'linkedin' THEN 1 WHEN 'instagram' THEN 2 ELSE 3 END`
      )
      .all(campaignId) as Record<string, unknown>[];

    const variants = rows.map((r) => this.buildVariantReview(r));
    return {
      campaignId: String(camp.campaign_id),
      name: String(camp.name),
      description: String(camp.description),
      launchDate: String(camp.launch_date),
      variants,
      summary: {
        total: variants.length,
        approved: variants.filter((v) => v.approvalStatus === "APPROVED").length,
        needsReapproval: variants.filter((v) => v.approvalStatus === "NEEDS_REAPPROVAL").length,
        pending: variants.filter((v) => v.approvalStatus === "PENDING_REVIEW").length,
        blockers: variants.reduce(
          (acc, v) => acc + v.preflightFindings.filter((f) => f.severity === "blocker").length,
          0
        ),
        warnings: variants.reduce(
          (acc, v) => acc + v.preflightFindings.filter((f) => f.severity === "warning").length,
          0
        )
      }
    };
  }

  public getVariant(variantId: string): CampaignVariantReview | null {
    const row = this.wb.db
      .prepare("SELECT * FROM campaign_variants WHERE variant_id = ?")
      .get(variantId) as Record<string, unknown> | undefined;
    return row ? this.buildVariantReview(row) : null;
  }

  /**
   * Edits a single channel variant. Only THIS variant's version & payload hash advance;
   * other channel approvals in the campaign remain completely intact.
   */
  public updateVariant(input: {
    variantId: string;
    caption?: string;
    linkUrl?: string;
    mediaRef?: string;
    altText?: string;
    updatedBy?: string;
  }): CampaignVariantReview {
    this.wb.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.wb.db
        .prepare("SELECT * FROM campaign_variants WHERE variant_id = ?")
        .get(input.variantId) as Record<string, unknown> | undefined;
      if (!existing) {
        throw new Error(`Variant '${input.variantId}' not found.`);
      }

      const nextCaption = input.caption ?? String(existing.caption);
      const nextLinkUrl = input.linkUrl ?? String(existing.link_url ?? "");
      const nextMediaRef = input.mediaRef ?? String(existing.media_ref ?? "");
      const nextAltText = input.altText ?? String(existing.alt_text ?? "");
      const channel = String(existing.channel);

      const nextHash = variantPayloadHash({
        channel,
        caption: nextCaption,
        linkUrl: nextLinkUrl,
        mediaRef: nextMediaRef,
        altText: nextAltText
      });

      const changed = nextHash !== String(existing.payload_hash);
      if (changed) {
        const nextVersion = Number(existing.variant_version) + 1;
        const now = new Date().toISOString();
        const actor = input.updatedBy ?? "teammate";
        this.wb.db
          .prepare(
            `UPDATE campaign_variants
             SET caption = ?, link_url = ?, media_ref = ?, alt_text = ?,
                 variant_version = ?, payload_hash = ?, updated_at = ?, updated_by = ?
             WHERE variant_id = ?`
          )
          .run(
            nextCaption,
            nextLinkUrl,
            nextMediaRef,
            nextAltText,
            nextVersion,
            nextHash,
            now,
            actor,
            input.variantId
          );

        // Keep linked launch post copy in sync in posts table too (without touching other channels)
        this.wb.db
          .prepare(
            `UPDATE posts
             SET caption = ?, link_url = ?, media_ref = ?, alt_text = ?, updated_at = ?, updated_by = ?
             WHERE post_id = ?`
          )
          .run(
            nextCaption,
            nextLinkUrl,
            nextMediaRef,
            nextAltText,
            now,
            actor,
            String(existing.post_id)
          );
      }

      this.wb.db.exec("COMMIT");
      return this.getVariant(input.variantId)!;
    } catch (err) {
      this.wb.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Version-bound client approval: refuses stale approvals if the variant changed since the
   * reviewer loaded the page, and refuses approval while publishing blockers remain.
   */
  public approveVariant(input: {
    variantId: string;
    expectedVersion: number;
    expectedPayloadHash: string;
    reviewerName: string;
  }): ApproveVariantResult {
    this.wb.db.exec("BEGIN IMMEDIATE");
    try {
      const current = this.getVariant(input.variantId);
      if (!current) {
        this.wb.db.exec("ROLLBACK");
        throw new Error(`Variant '${input.variantId}' not found.`);
      }

      if (
        current.variantVersion !== input.expectedVersion ||
        current.payloadHash !== input.expectedPayloadHash
      ) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "STALE_REVIEW_VERSION",
          message: `Stale approval blocked: you reviewed v${input.expectedVersion} (${input.expectedPayloadHash}), but ${current.channel} is now at v${current.variantVersion} (${current.payloadHash}). Refresh to inspect the exact diff before approving.`,
          variant: current
        };
      }

      if (current.hasBlockers) {
        this.wb.db.exec("ROLLBACK");
        return {
          ok: false,
          errorCode: "PREFLIGHT_BLOCKER",
          message: `Cannot approve ${current.channel} while publishing blocker(s) remain. Resolve preflight blockers first.`,
          variant: current
        };
      }

      const approvalId = `appr_${crypto.randomBytes(5).toString("hex")}`;
      const snapshot: SnapshotPayload = {
        caption: current.caption,
        linkUrl: current.linkUrl,
        mediaRef: current.mediaRef,
        altText: current.altText
      };
      this.wb.db
        .prepare(
          `INSERT INTO variant_approvals (
            approval_id, variant_id, approved_version, approved_payload_hash,
            approved_snapshot_json, reviewer_name, approved_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          approvalId,
          current.variantId,
          current.variantVersion,
          current.payloadHash,
          JSON.stringify(snapshot),
          input.reviewerName.trim() || "Client Reviewer",
          new Date().toISOString()
        );

      this.wb.db.exec("COMMIT");
      const updated = this.getVariant(input.variantId)!;
      return {
        ok: true,
        errorCode: null,
        message: `Approved ${updated.channel} v${updated.variantVersion} (hash ${updated.payloadHash}).`,
        variant: updated
      };
    } catch (err) {
      this.wb.db.exec("ROLLBACK");
      throw err;
    }
  }
}
