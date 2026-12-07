import type {
  AppliedBatch,
  ApplyPreviewResult,
  ApproveVariantResult,
  CampaignPackage,
  CampaignVariantReview,
  ChannelId,
  ChannelRule,
  ContentExperimentEvaluation,
  PreviewApprovalGrant,
  QueuePost,
  QueuePreview,
  TagRule,
  UndoBatchResult
} from "../shared/types.js";

export interface ReviewerAuthStatus {
  authenticated: boolean;
  reviewerName: string | null;
  signInConfigured: boolean;
}

let inMemoryReviewerCsrf = "";

export async function fetchReviewerStatus(): Promise<ReviewerAuthStatus> {
  const res = await fetch("/api/reviewer/status", {
    method: "GET",
    credentials: "same-origin"
  });
  const body = (await res.json()) as {
    authenticated: boolean;
    reviewerName: string | null;
    csrfToken: string | null;
    signInConfigured: boolean;
  };
  inMemoryReviewerCsrf = body.authenticated && body.csrfToken ? body.csrfToken : "";
  return {
    authenticated: body.authenticated,
    reviewerName: body.reviewerName,
    signInConfigured: body.signInConfigured
  };
}

export async function signInReviewer(input: {
  reviewerName: string;
  passcode: string;
}): Promise<{
  ok: boolean;
  errorCode?: string;
  message?: string;
  reviewerName?: string;
}> {
  const res = await fetch("/api/reviewer/sign-in", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
  const body = (await res.json()) as {
    ok: boolean;
    errorCode?: string;
    message?: string;
    reviewerName?: string;
    csrfToken?: string;
  };
  if (body.ok && body.csrfToken) {
    inMemoryReviewerCsrf = body.csrfToken;
  }
  return body;
}

export async function signOutReviewer(): Promise<void> {
  await fetch("/api/reviewer/sign-out", {
    method: "POST",
    credentials: "same-origin"
  });
  inMemoryReviewerCsrf = "";
}

export async function gqlRequest<T>(
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (inMemoryReviewerCsrf) {
    headers["X-Reviewer-CSRF"] = inMemoryReviewerCsrf;
  }
  const res = await fetch("/graphql", {
    method: "POST",
    credentials: "same-origin",
    headers,
    body: JSON.stringify({ query, variables })
  });
  const payload = (await res.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };
  if (payload.errors && payload.errors.length > 0) {
    throw new Error(payload.errors.map((e) => e.message).join("; "));
  }
  if (!payload.data) {
    throw new Error("Empty GraphQL response.");
  }
  return payload.data;
}

const PREVIEW_FIELDS = `
  previewId
  baseQueueRevision
  source
  blockedDates
  dailyCapOverrides
  previewHash
  status
  summary
  createdAt
  postRevisions
  moves {
    postId
    title
    channel
    tag
    action
    fromDate
    fromTime
    toDate
    toTime
    reason
    expectedPostRevision
  }
  unresolved {
    postId
    title
    channel
    tag
    currentDate
    currentTime
    reason
    violatedConstraints
  }
  preservedPins {
    postId
    title
    channel
    scheduledDate
    scheduledTime
    reason
  }
`;

export interface QueueStatePayload {
  queueRevision: number;
  posts: QueuePost[];
  channelRules: ChannelRule[];
  tagRules: TagRule[];
  recentPreviews: QueuePreview[];
  appliedBatches: AppliedBatch[];
}

export async function fetchQueueState(): Promise<QueueStatePayload> {
  const data = await gqlRequest<{ queueState: QueueStatePayload }>(`
    query QueueState {
      queueState {
        queueRevision
        posts {
          postId campaignId channel title caption linkUrl mediaRef altText
          tag scheduledDate scheduledTime pinned postRevision updatedAt updatedBy
        }
        channelRules { channel dailyCap defaultSlots }
        tagRules { tag allowedDays preferredTimes description }
        recentPreviews { ${PREVIEW_FIELDS} }
        appliedBatches { batchId previewId appliedQueueRevision movesCount appliedAt undoneAt }
      }
    }
  `);
  return data.queueState;
}

export async function fetchQueuePreview(previewId: string): Promise<QueuePreview | null> {
  const data = await gqlRequest<{ queuePreview: QueuePreview | null }>(
    `query OnePreview($previewId: String!) { queuePreview(previewId: $previewId) { ${PREVIEW_FIELDS} } }`,
    { previewId }
  );
  return data.queuePreview;
}

export async function createQueuePreview(input: {
  blockedDates: string[];
  dailyCapOverrides?: Partial<Record<ChannelId, number>>;
  source?: string;
}): Promise<QueuePreview> {
  const data = await gqlRequest<{ previewQueueReplan: QueuePreview }>(
    `mutation Preview($blockedDates: [String!]!, $dailyCapOverrides: DailyCapOverrideInput, $source: String) {
      previewQueueReplan(blockedDates: $blockedDates, dailyCapOverrides: $dailyCapOverrides, source: $source) {
        ${PREVIEW_FIELDS}
      }
    }`,
    {
      blockedDates: input.blockedDates,
      dailyCapOverrides: input.dailyCapOverrides ?? null,
      source: input.source ?? "ui"
    }
  );
  return data.previewQueueReplan;
}

export async function grantReviewerApproval(input: {
  previewId: string;
  expectedPreviewHash: string;
  expectedBaseQueueRevision: number;
  reviewerName?: string;
}): Promise<{
  ok: boolean;
  errorCode: string | null;
  message: string;
  grant: PreviewApprovalGrant | null;
  conflicts: ApplyPreviewResult["conflicts"];
}> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (inMemoryReviewerCsrf) {
    headers["X-Reviewer-CSRF"] = inMemoryReviewerCsrf;
  }
  const res = await fetch("/api/reviewer/approve-preview", {
    method: "POST",
    credentials: "same-origin",
    headers,
    body: JSON.stringify(input)
  });
  return (await res.json()) as {
    ok: boolean;
    errorCode: string | null;
    message: string;
    grant: PreviewApprovalGrant | null;
    conflicts: ApplyPreviewResult["conflicts"];
  };
}

export async function applyQueuePreview(input: {
  previewId: string;
  approvalId: string;
}): Promise<ApplyPreviewResult> {
  const data = await gqlRequest<{ applyQueuePreview: ApplyPreviewResult }>(
    `mutation Apply($previewId: String!, $approvalId: String!) {
      applyQueuePreview(previewId: $previewId, approvalId: $approvalId) {
        ok
        errorCode
        message
        newQueueRevision
        batch { batchId previewId appliedQueueRevision movesCount appliedAt undoneAt }
        conflicts { postId title expectedRevision currentRevision updatedBy detail }
      }
    }`,
    input
  );
  return data.applyQueuePreview;
}

export async function undoAppliedBatch(batchId: string): Promise<UndoBatchResult> {
  const data = await gqlRequest<{ undoAppliedBatch: UndoBatchResult }>(
    `mutation Undo($batchId: String!) {
      undoAppliedBatch(batchId: $batchId) {
        ok partial message newQueueRevision restoredPostIds
        conflicts { postId title reason updatedBy }
      }
    }`,
    { batchId }
  );
  return data.undoAppliedBatch;
}

export async function updateQueuePost(input: {
  postId: string;
  title?: string;
  caption?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  pinned?: boolean;
  tag?: string;
  updatedBy?: string;
}): Promise<{ post: QueuePost; queueRevision: number }> {
  const data = await gqlRequest<{ updateQueuePost: { post: QueuePost; queueRevision: number } }>(
    `mutation UpdatePost(
      $postId: String!, $title: String, $caption: String, $scheduledDate: String,
      $scheduledTime: String, $pinned: Boolean, $tag: String, $updatedBy: String
    ) {
      updateQueuePost(
        postId: $postId, title: $title, caption: $caption, scheduledDate: $scheduledDate,
        scheduledTime: $scheduledTime, pinned: $pinned, tag: $tag, updatedBy: $updatedBy
      ) {
        queueRevision
        post {
          postId campaignId channel title caption linkUrl mediaRef altText
          tag scheduledDate scheduledTime pinned postRevision updatedAt updatedBy
        }
      }
    }`,
    input
  );
  return data.updateQueuePost;
}

const VARIANT_FIELDS = `
  variantId campaignId postId channel title caption linkUrl mediaRef altText
  variantVersion payloadHash updatedAt updatedBy approvalStatus
  approvedVersion approvedPayloadHash approvedBy approvedAt hasBlockers
  diffsSinceApproval { field label before after }
  preflightFindings { code severity field message sourceDoc }
`;

export async function fetchCampaignPackage(): Promise<CampaignPackage> {
  const data = await gqlRequest<{ campaignPackage: CampaignPackage }>(`
    query Campaign {
      campaignPackage {
        campaignId name description launchDate
        summary { total approved needsReapproval pending blockers warnings }
        variants { ${VARIANT_FIELDS} }
      }
    }
  `);
  return data.campaignPackage;
}

export async function updateCampaignVariant(input: {
  variantId: string;
  caption?: string;
  linkUrl?: string;
  mediaRef?: string;
  altText?: string;
  updatedBy?: string;
}): Promise<CampaignVariantReview> {
  const data = await gqlRequest<{ updateCampaignVariant: CampaignVariantReview }>(
    `mutation EditVariant(
      $variantId: String!, $caption: String, $linkUrl: String,
      $mediaRef: String, $altText: String, $updatedBy: String
    ) {
      updateCampaignVariant(
        variantId: $variantId, caption: $caption, linkUrl: $linkUrl,
        mediaRef: $mediaRef, altText: $altText, updatedBy: $updatedBy
      ) { ${VARIANT_FIELDS} }
    }`,
    input
  );
  return data.updateCampaignVariant;
}

export async function approveCampaignVariant(input: {
  variantId: string;
  expectedVersion: number;
  expectedPayloadHash: string;
  reviewerName: string;
}): Promise<ApproveVariantResult> {
  const data = await gqlRequest<{ approveCampaignVariant: ApproveVariantResult }>(
    `mutation Approve(
      $variantId: String!, $expectedVersion: Int!,
      $expectedPayloadHash: String!, $reviewerName: String!
    ) {
      approveCampaignVariant(
        variantId: $variantId, expectedVersion: $expectedVersion,
        expectedPayloadHash: $expectedPayloadHash, reviewerName: $reviewerName
      ) {
        ok errorCode message
        variant { ${VARIANT_FIELDS} }
      }
    }`,
    input
  );
  return data.approveCampaignVariant;
}

const EXPERIMENT_FIELDS = `
  experimentId campaignId name observation hypothesis channel postFormat variableName
  groupALabel groupBLabel primaryMetric targetAgeHours minPostsPerGroup evaluationNowIso
  lifetimeHeadline lifetimeSkewWarning verdict verdictLabel verdictExplanation
  causationDisclaimer missingEvidenceReasons
  groupA {
    groupKey label totalPosts avgAgeHours lifetimeAvgMetric
    comparableCount missingTargetSnapshotCount invalidTargetSnapshotCount
    mislabeledTimeGroupCount incomparableFormatCount sameAgeAvgMetric
  }
  groupB {
    groupKey label totalPosts avgAgeHours lifetimeAvgMetric
    comparableCount missingTargetSnapshotCount invalidTargetSnapshotCount
    mislabeledTimeGroupCount incomparableFormatCount sameAgeAvgMetric
  }
  posts {
    expPostId experimentId groupKey title channel postFormat publishedAt
    timeSlotLabel postAgeHoursNow lifetimeImpressions lifetimeEngagements lifetimeClicks
    comparableFormat timeGroupValid exclusionReason
    snapshots { snapshotId expPostId ageHours actualAgeHours validForTargetWindow capturedAt impressions engagements clicks }
    targetAgeSnapshot { snapshotId expPostId ageHours actualAgeHours validForTargetWindow capturedAt impressions engagements clicks }
  }
`;

export async function fetchExperiments(): Promise<ContentExperimentEvaluation[]> {
  const data = await gqlRequest<{ experiments: ContentExperimentEvaluation[] }>(`
    query Experiments {
      experiments { ${EXPERIMENT_FIELDS} }
    }
  `);
  return data.experiments;
}

export async function createExperiment(input: {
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
}): Promise<ContentExperimentEvaluation> {
  const data = await gqlRequest<{ createExperiment: ContentExperimentEvaluation }>(
    `mutation CreateExp(
      $name: String!, $observation: String!, $hypothesis: String!, $channel: String!,
      $postFormat: String!, $variableName: String!, $groupALabel: String!, $groupBLabel: String!,
      $primaryMetric: String!, $targetAgeHours: Int!, $minPostsPerGroup: Int!
    ) {
      createExperiment(
        name: $name, observation: $observation, hypothesis: $hypothesis, channel: $channel,
        postFormat: $postFormat, variableName: $variableName, groupALabel: $groupALabel,
        groupBLabel: $groupBLabel, primaryMetric: $primaryMetric,
        targetAgeHours: $targetAgeHours, minPostsPerGroup: $minPostsPerGroup
      ) { ${EXPERIMENT_FIELDS} }
    }`,
    input
  );
  return data.createExperiment;
}

export async function planNextExperimentTrial(experimentId: string): Promise<QueuePreview> {
  const data = await gqlRequest<{ planNextExperimentTrial: QueuePreview }>(
    `mutation PlanTrial($experimentId: String!) {
      planNextExperimentTrial(experimentId: $experimentId) { ${PREVIEW_FIELDS} }
    }`,
    { experimentId }
  );
  return data.planNextExperimentTrial;
}

export async function resetDemoData(): Promise<void> {
  await gqlRequest<{ resetDemoData: boolean }>(`mutation Reset { resetDemoData }`);
}
