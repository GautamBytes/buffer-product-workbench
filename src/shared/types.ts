export type ChannelId = "linkedin" | "instagram" | "threads";

export const CHANNELS: readonly ChannelId[] = ["linkedin", "instagram", "threads"] as const;

export const CHANNEL_META: Record<
  ChannelId,
  { label: string; handle: string; shortLabel: string; color: string }
> = {
  linkedin: {
    label: "LinkedIn",
    handle: "Buffer · Company Page",
    shortLabel: "LI",
    color: "#0A66C2"
  },
  instagram: {
    label: "Instagram",
    handle: "@buffer",
    shortLabel: "IG",
    color: "#C13584"
  },
  threads: {
    label: "Threads",
    handle: "@buffer",
    shortLabel: "TH",
    color: "#111827"
  }
};

export const WEEK_DAYS = [
  { date: "2026-05-18", label: "Mon", shortDate: "May 18" },
  { date: "2026-05-19", label: "Tue", shortDate: "May 19" },
  { date: "2026-05-20", label: "Wed", shortDate: "May 20" },
  { date: "2026-05-21", label: "Thu", shortDate: "May 21" },
  { date: "2026-05-22", label: "Fri", shortDate: "May 22" }
] as const;

export interface QueuePost {
  postId: string;
  campaignId: string | null;
  channel: ChannelId;
  title: string;
  caption: string;
  linkUrl: string;
  mediaRef: string;
  altText: string;
  tag: string;
  scheduledDate: string;
  scheduledTime: string;
  pinned: boolean;
  postRevision: number;
  updatedAt: string;
  updatedBy: string;
}

export interface ChannelRule {
  channel: ChannelId;
  dailyCap: number;
  defaultSlots: string[];
}

export interface TagRule {
  tag: string;
  allowedDays: string[];
  preferredTimes: string[];
  description: string;
}

export interface PlannedMove {
  postId: string;
  title: string;
  channel: ChannelId;
  tag: string;
  action: "MOVE" | "ADD_TRIAL";
  fromDate: string | null;
  fromTime: string | null;
  toDate: string;
  toTime: string;
  reason: string;
  expectedPostRevision: number;
  draftPost?: {
    title: string;
    caption: string;
    linkUrl: string;
    mediaRef: string;
    altText: string;
    tag: string;
  };
}

export interface UnresolvedPost {
  postId: string;
  title: string;
  channel: ChannelId;
  tag: string;
  currentDate: string | null;
  currentTime: string | null;
  reason: string;
  violatedConstraints: string[];
}

export interface PreservedPin {
  postId: string;
  title: string;
  channel: ChannelId;
  scheduledDate: string;
  scheduledTime: string;
  reason: string;
}

export interface QueuePreview {
  previewId: string;
  baseQueueRevision: number;
  source: "ui" | "graphql" | "mcp" | "experiment";
  blockedDates: string[];
  dailyCapOverrides: Partial<Record<ChannelId, number>>;
  moves: PlannedMove[];
  unresolved: UnresolvedPost[];
  preservedPins: PreservedPin[];
  postRevisions: Record<string, number>;
  previewHash: string;
  status: "PENDING" | "APPLIED" | "STALE" | "UNDONE";
  summary: string;
  createdAt: string;
}

export interface AppliedBatch {
  batchId: string;
  previewId: string;
  appliedQueueRevision: number;
  movesCount: number;
  appliedAt: string;
  undoneAt: string | null;
}

export interface PreviewApprovalGrant {
  approvalId: string;
  previewId: string;
  previewHash: string;
  baseQueueRevision: number;
  reviewerName: string;
  createdAt: string;
  consumedAt: string | null;
}

export interface ApplyPreviewResult {
  ok: boolean;
  errorCode: string | null;
  message: string;
  newQueueRevision: number | null;
  batch: AppliedBatch | null;
  conflicts: Array<{
    postId: string;
    title: string;
    expectedRevision: number;
    currentRevision: number;
    updatedBy: string;
    detail: string;
  }>;
}

export interface UndoBatchResult {
  ok: boolean;
  partial: boolean;
  message: string;
  newQueueRevision: number;
  restoredPostIds: string[];
  conflicts: Array<{
    postId: string;
    title: string;
    reason: string;
    updatedBy: string;
  }>;
}

export interface PreflightFinding {
  code: string;
  severity: "blocker" | "warning";
  field: "caption" | "linkUrl" | "mediaRef" | "altText";
  message: string;
  sourceDoc: string;
}

export interface VariantDiffEntry {
  field: "caption" | "linkUrl" | "mediaRef" | "altText";
  label: string;
  before: string;
  after: string;
}

export interface CampaignVariantReview {
  variantId: string;
  campaignId: string;
  postId: string;
  channel: ChannelId;
  title: string;
  caption: string;
  linkUrl: string;
  mediaRef: string;
  altText: string;
  variantVersion: number;
  payloadHash: string;
  updatedAt: string;
  updatedBy: string;
  approvalStatus: "PENDING_REVIEW" | "APPROVED" | "NEEDS_REAPPROVAL";
  approvedVersion: number | null;
  approvedPayloadHash: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  diffsSinceApproval: VariantDiffEntry[];
  preflightFindings: PreflightFinding[];
  hasBlockers: boolean;
}

export interface CampaignPackage {
  campaignId: string;
  name: string;
  description: string;
  launchDate: string;
  variants: CampaignVariantReview[];
  summary: {
    total: number;
    approved: number;
    needsReapproval: number;
    pending: number;
    blockers: number;
    warnings: number;
  };
}

export interface ApproveVariantResult {
  ok: boolean;
  errorCode: string | null;
  message: string;
  variant: CampaignVariantReview;
}

export interface ExperimentSnapshot {
  snapshotId: string;
  expPostId: string;
  ageHours: number;
  actualAgeHours: number;
  validForTargetWindow: boolean;
  capturedAt: string;
  impressions: number;
  engagements: number;
  clicks: number;
}

export interface ExperimentPostRecord {
  expPostId: string;
  experimentId: string;
  groupKey: "A" | "B";
  title: string;
  channel: ChannelId;
  postFormat: string;
  publishedAt: string;
  timeSlotLabel: string;
  postAgeHoursNow: number;
  lifetimeImpressions: number;
  lifetimeEngagements: number;
  lifetimeClicks: number;
  snapshots: ExperimentSnapshot[];
  targetAgeSnapshot: ExperimentSnapshot | null;
  comparableFormat: boolean;
  timeGroupValid: boolean;
  exclusionReason: string | null;
}

export interface ExperimentGroupStats {
  groupKey: "A" | "B";
  label: string;
  totalPosts: number;
  avgAgeHours: number;
  lifetimeAvgMetric: number;
  comparableCount: number;
  missingTargetSnapshotCount: number;
  invalidTargetSnapshotCount: number;
  mislabeledTimeGroupCount: number;
  incomparableFormatCount: number;
  sameAgeAvgMetric: number | null;
}

export interface ContentExperimentEvaluation {
  experimentId: string;
  campaignId: string;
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
  evaluationNowIso: string;
  lifetimeHeadline: string;
  lifetimeSkewWarning: string | null;
  verdict: "INCONCLUSIVE" | "OBSERVED_DIFFERENCE";
  verdictLabel: string;
  verdictExplanation: string;
  causationDisclaimer: string;
  missingEvidenceReasons: string[];
  groupA: ExperimentGroupStats;
  groupB: ExperimentGroupStats;
  posts: ExperimentPostRecord[];
}
