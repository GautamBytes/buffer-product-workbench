import { buildSchema, graphql } from "graphql";
import type { ChannelId } from "../shared/types.js";
import { CampaignReviewService } from "./campaignReview.js";
import { WorkbenchDatabase } from "./db.js";
import { ContentExperimentsService } from "./experiments.js";
import { QueuePlannerService } from "./queuePlanner.js";
import { ReviewerAuthAuthority, type ReviewerSession } from "./reviewerAuth.js";

export const schema = buildSchema(`
  scalar JSON

  type ChannelRule {
    channel: String!
    dailyCap: Int!
    defaultSlots: [String!]!
  }

  type TagRule {
    tag: String!
    allowedDays: [String!]!
    preferredTimes: [String!]!
    description: String!
  }

  type QueuePost {
    postId: String!
    campaignId: String
    channel: String!
    title: String!
    caption: String!
    linkUrl: String!
    mediaRef: String!
    altText: String!
    tag: String!
    scheduledDate: String!
    scheduledTime: String!
    pinned: Boolean!
    postRevision: Int!
    updatedAt: String!
    updatedBy: String!
  }

  type PlannedMove {
    postId: String!
    title: String!
    channel: String!
    tag: String!
    action: String!
    fromDate: String
    fromTime: String
    toDate: String!
    toTime: String!
    reason: String!
    expectedPostRevision: Int!
  }

  type UnresolvedPost {
    postId: String!
    title: String!
    channel: String!
    tag: String!
    currentDate: String
    currentTime: String
    reason: String!
    violatedConstraints: [String!]!
  }

  type PreservedPin {
    postId: String!
    title: String!
    channel: String!
    scheduledDate: String!
    scheduledTime: String!
    reason: String!
  }

  type QueuePreview {
    previewId: String!
    baseQueueRevision: Int!
    source: String!
    blockedDates: [String!]!
    dailyCapOverrides: JSON!
    moves: [PlannedMove!]!
    unresolved: [UnresolvedPost!]!
    preservedPins: [PreservedPin!]!
    postRevisions: JSON!
    previewHash: String!
    status: String!
    summary: String!
    createdAt: String!
  }

  type AppliedBatch {
    batchId: String!
    previewId: String!
    appliedQueueRevision: Int!
    movesCount: Int!
    appliedAt: String!
    undoneAt: String
  }

  type QueueState {
    queueRevision: Int!
    posts: [QueuePost!]!
    channelRules: [ChannelRule!]!
    tagRules: [TagRule!]!
    recentPreviews: [QueuePreview!]!
    appliedBatches: [AppliedBatch!]!
  }

  type UpdatePostResult {
    post: QueuePost!
    queueRevision: Int!
  }

  type ApplyConflict {
    postId: String!
    title: String!
    expectedRevision: Int!
    currentRevision: Int!
    updatedBy: String!
    detail: String!
  }

  type ApplyPreviewResult {
    ok: Boolean!
    errorCode: String
    message: String!
    newQueueRevision: Int
    batch: AppliedBatch
    conflicts: [ApplyConflict!]!
  }

  type UndoConflict {
    postId: String!
    title: String!
    reason: String!
    updatedBy: String!
  }

  type UndoBatchResult {
    ok: Boolean!
    partial: Boolean!
    message: String!
    newQueueRevision: Int!
    restoredPostIds: [String!]!
    conflicts: [UndoConflict!]!
  }

  type PreflightFinding {
    code: String!
    severity: String!
    field: String!
    message: String!
    sourceDoc: String!
  }

  type VariantDiffEntry {
    field: String!
    label: String!
    before: String!
    after: String!
  }

  type CampaignVariantReview {
    variantId: String!
    campaignId: String!
    postId: String!
    channel: String!
    title: String!
    caption: String!
    linkUrl: String!
    mediaRef: String!
    altText: String!
    variantVersion: Int!
    payloadHash: String!
    updatedAt: String!
    updatedBy: String!
    approvalStatus: String!
    approvedVersion: Int
    approvedPayloadHash: String
    approvedBy: String
    approvedAt: String
    diffsSinceApproval: [VariantDiffEntry!]!
    preflightFindings: [PreflightFinding!]!
    hasBlockers: Boolean!
  }

  type CampaignSummary {
    total: Int!
    approved: Int!
    needsReapproval: Int!
    pending: Int!
    blockers: Int!
    warnings: Int!
  }

  type CampaignPackage {
    campaignId: String!
    name: String!
    description: String!
    launchDate: String!
    variants: [CampaignVariantReview!]!
    summary: CampaignSummary!
  }

  type ApproveVariantResult {
    ok: Boolean!
    errorCode: String
    message: String!
    variant: CampaignVariantReview!
  }

  type ExperimentSnapshot {
    snapshotId: String!
    expPostId: String!
    ageHours: Int!
    actualAgeHours: Float!
    validForTargetWindow: Boolean!
    capturedAt: String!
    impressions: Int!
    engagements: Int!
    clicks: Int!
  }

  type ExperimentPostRecord {
    expPostId: String!
    experimentId: String!
    groupKey: String!
    title: String!
    channel: String!
    postFormat: String!
    publishedAt: String!
    timeSlotLabel: String!
    postAgeHoursNow: Float!
    lifetimeImpressions: Int!
    lifetimeEngagements: Int!
    lifetimeClicks: Int!
    snapshots: [ExperimentSnapshot!]!
    targetAgeSnapshot: ExperimentSnapshot
    comparableFormat: Boolean!
    timeGroupValid: Boolean!
    exclusionReason: String
  }

  type ExperimentGroupStats {
    groupKey: String!
    label: String!
    totalPosts: Int!
    avgAgeHours: Float!
    lifetimeAvgMetric: Float!
    comparableCount: Int!
    missingTargetSnapshotCount: Int!
    invalidTargetSnapshotCount: Int!
    mislabeledTimeGroupCount: Int!
    incomparableFormatCount: Int!
    sameAgeAvgMetric: Float
  }

  type ContentExperimentEvaluation {
    experimentId: String!
    campaignId: String!
    name: String!
    observation: String!
    hypothesis: String!
    channel: String!
    postFormat: String!
    variableName: String!
    groupALabel: String!
    groupBLabel: String!
    primaryMetric: String!
    targetAgeHours: Int!
    minPostsPerGroup: Int!
    evaluationNowIso: String!
    lifetimeHeadline: String!
    lifetimeSkewWarning: String
    verdict: String!
    verdictLabel: String!
    verdictExplanation: String!
    causationDisclaimer: String!
    missingEvidenceReasons: [String!]!
    groupA: ExperimentGroupStats!
    groupB: ExperimentGroupStats!
    posts: [ExperimentPostRecord!]!
  }

  input DailyCapOverrideInput {
    linkedin: Int
    instagram: Int
    threads: Int
  }

  type Query {
    queueState: QueueState!
    queuePreview(previewId: String!): QueuePreview
    campaignPackage(campaignId: String): CampaignPackage!
    experiments: [ContentExperimentEvaluation!]!
    experiment(experimentId: String!): ContentExperimentEvaluation!
  }

  type Mutation {
    previewQueueReplan(
      blockedDates: [String!]!
      dailyCapOverrides: DailyCapOverrideInput
      source: String
    ): QueuePreview!

    applyQueuePreview(
      previewId: String!
      approvalId: String
    ): ApplyPreviewResult!

    undoAppliedBatch(batchId: String!): UndoBatchResult!

    updateQueuePost(
      postId: String!
      title: String
      caption: String
      scheduledDate: String
      scheduledTime: String
      pinned: Boolean
      tag: String
      updatedBy: String
    ): UpdatePostResult!

    updateChannelCap(channel: String!, dailyCap: Int!): ChannelRule!

    updateCampaignVariant(
      variantId: String!
      caption: String
      linkUrl: String
      mediaRef: String
      altText: String
      updatedBy: String
    ): CampaignVariantReview!

    approveCampaignVariant(
      variantId: String!
      expectedVersion: Int!
      expectedPayloadHash: String!
      reviewerName: String!
    ): ApproveVariantResult!

    createExperiment(
      name: String!
      observation: String!
      hypothesis: String!
      channel: String!
      postFormat: String!
      variableName: String!
      groupALabel: String!
      groupBLabel: String!
      primaryMetric: String!
      targetAgeHours: Int!
      minPostsPerGroup: Int!
    ): ContentExperimentEvaluation!

    planNextExperimentTrial(experimentId: String!): QueuePreview!

    resetDemoData: Boolean!
  }
`);

export interface GraphqlContext {
  reviewerSession: ReviewerSession | null;
}

export interface WorkbenchServices {
  wb: WorkbenchDatabase;
  reviewerAuth: ReviewerAuthAuthority;
  planner: QueuePlannerService;
  campaignReview: CampaignReviewService;
  experiments: ContentExperimentsService;
}

export function createServices(
  dbPath?: string,
  reviewerAuth?: ReviewerAuthAuthority
): WorkbenchServices {
  const wb = new WorkbenchDatabase(dbPath);
  const auth = reviewerAuth ?? new ReviewerAuthAuthority();
  const planner = new QueuePlannerService(wb, auth);
  const campaignReview = new CampaignReviewService(wb);
  const experiments = new ContentExperimentsService(wb, planner);
  return { wb, reviewerAuth: auth, planner, campaignReview, experiments };
}

export function createRootResolvers(services: WorkbenchServices) {
  return {
    queueState: () => services.planner.getQueueState(),
    queuePreview: (args: { previewId: string }) => services.planner.getPreview(args.previewId),
    campaignPackage: (args: { campaignId?: string }) =>
      services.campaignReview.getCampaignPackage(args.campaignId),
    experiments: () => services.experiments.listExperiments(),
    experiment: (args: { experimentId: string }) =>
      services.experiments.evaluateExperiment(args.experimentId),

    previewQueueReplan: (args: {
      blockedDates: string[];
      dailyCapOverrides?: Partial<Record<ChannelId, number>>;
      source?: "ui" | "graphql" | "mcp" | "experiment";
    }) =>
      services.planner.previewReplan({
        blockedDates: args.blockedDates,
        dailyCapOverrides: args.dailyCapOverrides ?? {},
        source: args.source ?? "graphql"
      }),

    applyQueuePreview: (
      args: { previewId: string; approvalId?: string | null },
      context: GraphqlContext
    ) =>
      services.planner.applyPreview({
        previewId: args.previewId,
        approvalId: args.approvalId,
        reviewerSessionId: context.reviewerSession?.sessionId ?? null
      }),

    undoAppliedBatch: (args: { batchId: string }) =>
      services.planner.undoAppliedBatch(args.batchId),

    updateQueuePost: (args: {
      postId: string;
      title?: string;
      caption?: string;
      scheduledDate?: string;
      scheduledTime?: string;
      pinned?: boolean;
      tag?: string;
      updatedBy?: string;
    }) => services.planner.updatePost(args),

    updateChannelCap: (args: { channel: ChannelId; dailyCap: number }) =>
      services.planner.updateChannelRule(args.channel, args.dailyCap),

    updateCampaignVariant: (args: {
      variantId: string;
      caption?: string;
      linkUrl?: string;
      mediaRef?: string;
      altText?: string;
      updatedBy?: string;
    }) => services.campaignReview.updateVariant(args),

    approveCampaignVariant: (args: {
      variantId: string;
      expectedVersion: number;
      expectedPayloadHash: string;
      reviewerName: string;
    }) => services.campaignReview.approveVariant(args),

    createExperiment: (args: {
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
    }) => services.experiments.createExperiment(args),

    planNextExperimentTrial: (args: { experimentId: string }) =>
      services.experiments.planNextTrialInQueue(args.experimentId),

    resetDemoData: () => {
      services.wb.resetToSeed();
      return true;
    }
  };
}

export async function executeGraphql(
  services: WorkbenchServices,
  source: string,
  variableValues?: Record<string, unknown>,
  contextValue: GraphqlContext = { reviewerSession: null }
) {
  return graphql({
    schema,
    source,
    rootValue: createRootResolvers(services),
    contextValue,
    variableValues
  });
}
