import type { ChannelRule, TagRule } from "../shared/types.js";

export const CAMPAIGN_ID = "camp_notes_2026";
export const FIXTURE_CLOCK_ISO = "2026-05-19T21:00:00Z";

export const SEED_CAMPAIGN = {
  campaignId: CAMPAIGN_ID,
  name: "Buffer Notes 2.0 Launch",
  description:
    "Synthetic product launch carried across Queue Planner, Campaign Review, and Content Experiments. Zero live social API calls.",
  launchDate: "2026-05-19"
};

export const SEED_CHANNEL_RULES: ChannelRule[] = [
  { channel: "linkedin", dailyCap: 2, defaultSlots: ["09:00", "15:00"] },
  { channel: "instagram", dailyCap: 2, defaultSlots: ["10:00", "16:00"] },
  { channel: "threads", dailyCap: 2, defaultSlots: ["09:30", "14:00"] }
];

export const SEED_TAG_RULES: TagRule[] = [
  {
    tag: "launch",
    allowedDays: ["2026-05-19"],
    preferredTimes: ["09:00"],
    description: "Pinned launch day announcements; fixed on Tue May 19 unless explicitly unpinned."
  },
  {
    tag: "product-tips",
    allowedDays: ["2026-05-18", "2026-05-20", "2026-05-21", "2026-05-22"],
    preferredTimes: ["09:00", "15:00"],
    description: "Educational product walkthroughs; avoids Tue launch day to keep focus on launch posts."
  },
  {
    tag: "behind-the-scenes",
    allowedDays: ["2026-05-18", "2026-05-20", "2026-05-21", "2026-05-22"],
    preferredTimes: ["10:00", "16:00"],
    description: "Design and engineering build notes; prefers mid-morning or late afternoon slots."
  },
  {
    tag: "customer-story",
    allowedDays: ["2026-05-20", "2026-05-21"],
    preferredTimes: ["10:00", "14:00"],
    description: "Mid-week customer proof (Wed–Thu only); surfaces unresolved conflicts if both Wed & Thu are unavailable."
  },
  {
    tag: "experiment-trial",
    allowedDays: ["2026-05-21", "2026-05-22"],
    preferredTimes: ["09:00", "15:00"],
    description: "Controlled timing trials scheduled from Content Experiments."
  }
];

export interface SeedPost {
  postId: string;
  campaignId: string | null;
  channel: "linkedin" | "instagram" | "threads";
  title: string;
  caption: string;
  linkUrl: string;
  mediaRef: string;
  altText: string;
  tag: string;
  scheduledDate: string;
  scheduledTime: string;
  pinned: boolean;
}

export const SEED_POSTS: SeedPost[] = [
  // Pinned Tuesday Launch Anchor (also the 3 Campaign Review variants!)
  {
    postId: "post_li_launch",
    campaignId: CAMPAIGN_ID,
    channel: "linkedin",
    title: "Notes 2.0 Launch Announcement",
    caption:
      "Introducing Notes 2.0 in Buffer: review drafts, resolve edits, and keep client sign-offs tied to the exact post version — without digging through Slack threads. Read the full launch walkthrough:",
    linkUrl: "https://buffer.example/blog/notes-2-launch",
    mediaRef: "notes-2-launch-carousel.png",
    altText: "Buffer composer showing a side-by-side Notes 2.0 thread with versioned approval badge.",
    tag: "launch",
    scheduledDate: "2026-05-19",
    scheduledTime: "09:00",
    pinned: true
  },
  {
    postId: "post_ig_launch",
    campaignId: CAMPAIGN_ID,
    channel: "instagram",
    title: "Notes 2.0 Launch Carousel",
    caption:
      "Notes 2.0 is live in Buffer. Keep team feedback, @mentions, and client approvals right next to your scheduled posts instead of scattered spreadsheets. Tap the link in bio for the 2-minute tour.",
    linkUrl: "",
    mediaRef: "notes-2-ig-carousel-4x5.png",
    altText: "Four-slide Instagram carousel illustrating Notes 2.0 feedback and client sign-off flow.",
    tag: "launch",
    scheduledDate: "2026-05-19",
    scheduledTime: "09:00",
    pinned: true
  },
  {
    postId: "post_th_launch",
    campaignId: CAMPAIGN_ID,
    channel: "threads",
    title: "Notes 2.0 Launch Thread",
    caption:
      "We just shipped Notes 2.0 in Buffer. Leave feedback right next to the post, keep approvals tied to the version you actually reviewed, and spend less time chasing sign-offs.",
    linkUrl: "https://buffer.example/notes-2",
    mediaRef: "",
    altText: "",
    tag: "launch",
    scheduledDate: "2026-05-19",
    scheduledTime: "09:00",
    pinned: true
  },
  // Wednesday May 20 posts (primary target when blocking Wed May 20!)
  {
    postId: "post_li_product",
    campaignId: CAMPAIGN_ID,
    channel: "linkedin",
    title: "3 Ways Small Teams Review Queues Faster",
    caption:
      "How lean marketing teams review a full week of LinkedIn, Instagram, and Threads posts in 15 minutes using Notes 2.0.",
    linkUrl: "https://buffer.example/resources/calm-queue-reviews",
    mediaRef: "queue-review-checklist.png",
    altText: "Checklist graphic of three async social queue review habits.",
    tag: "product-tips",
    scheduledDate: "2026-05-20",
    scheduledTime: "09:00",
    pinned: false
  },
  {
    postId: "post_ig_bts",
    campaignId: CAMPAIGN_ID,
    channel: "instagram",
    title: "Design BTS: Simplifying the Review Drawer",
    caption:
      "Behind the scenes: how we cut 6 clicks out of the approval flow while keeping every version diff visible.",
    linkUrl: "",
    mediaRef: "design-bts-review-drawer.png",
    altText: "Before and after Figma wireframes of the Notes 2.0 review panel.",
    tag: "behind-the-scenes",
    scheduledDate: "2026-05-20",
    scheduledTime: "10:00",
    pinned: false
  },
  {
    postId: "post_th_story",
    campaignId: CAMPAIGN_ID,
    channel: "threads",
    title: "Agency Story: 4 Days to 20-Minute Sign-Offs",
    caption:
      "A 3-person agency tested Notes 2.0 on their May launches and cut client approval cycles from 4 days to 20 minutes.",
    linkUrl: "https://buffer.example/stories/harbor-studio",
    mediaRef: "",
    altText: "",
    tag: "customer-story",
    scheduledDate: "2026-05-20",
    scheduledTime: "14:00",
    pinned: false
  },
  // Thursday & Friday supporting launch week posts
  {
    postId: "post_li_story",
    campaignId: CAMPAIGN_ID,
    channel: "linkedin",
    title: "Customer Spotlight: Harbor Studio Launch Workflow",
    caption:
      "Why Harbor Studio ditched spreadsheet approval trackers for versioned channel sign-offs inside Buffer.",
    linkUrl: "https://buffer.example/stories/harbor-studio",
    mediaRef: "harbor-studio-quote.png",
    altText: "Pull quote card from Harbor Studio creative director.",
    tag: "customer-story",
    scheduledDate: "2026-05-21",
    scheduledTime: "10:00",
    pinned: false
  },
  {
    postId: "post_ig_tips",
    campaignId: CAMPAIGN_ID,
    channel: "instagram",
    title: "5 Preflight Checks Before Cross-Posting",
    caption:
      "Save this 5-point preflight checklist before you schedule across LinkedIn, Instagram, and Threads.",
    linkUrl: "",
    mediaRef: "preflight-5-checks.png",
    altText: "Five-card visual guide to cross-channel social preflight checks.",
    tag: "product-tips",
    scheduledDate: "2026-05-21",
    scheduledTime: "16:00",
    pinned: false
  },
  {
    postId: "post_th_tips",
    campaignId: CAMPAIGN_ID,
    channel: "threads",
    title: "Quick Tip: Pin Your Launch Slot First",
    caption:
      "Pro tip when a launch shifts mid-week: pin your anchor post before reshuffling the rest of your queue.",
    linkUrl: "",
    mediaRef: "",
    altText: "",
    tag: "product-tips",
    scheduledDate: "2026-05-22",
    scheduledTime: "09:30",
    pinned: false
  }
];

export interface SeedExperiment {
  experimentId: string;
  campaignId: string;
  name: string;
  observation: string;
  hypothesis: string;
  channel: "linkedin" | "instagram" | "threads";
  postFormat: string;
  variableName: string;
  groupALabel: string;
  groupBLabel: string;
  primaryMetric: "engagements" | "impressions" | "clicks";
  targetAgeHours: number;
  minPostsPerGroup: number;
  posts: Array<{
    expPostId: string;
    groupKey: "A" | "B";
    title: string;
    channel: "linkedin" | "instagram" | "threads";
    postFormat: string;
    publishedAt: string;
    timeSlotLabel: string;
    postAgeHoursNow: number;
    lifetimeImpressions: number;
    lifetimeEngagements: number;
    lifetimeClicks: number;
    snapshots: Array<{
      ageHours: number;
      capturedAt: string;
      impressions: number;
      engagements: number;
      clicks: number;
    }>;
  }>;
}

export const SEED_EXPERIMENTS: SeedExperiment[] = [
  {
    experimentId: "exp_notes_timing_skewed",
    campaignId: CAMPAIGN_ID,
    name: "Notes 2.0 Launch — LinkedIn Carousel Timing (Age-Skewed Live Trial)",
    observation:
      "Buffer Insights AI Takeaways flagged that morning LinkedIn carousels look 2x higher on lifetime engagements — but our afternoon launch carousels were published much more recently.",
    hypothesis:
      "On LinkedIn carousels for Notes 2.0, comparing Morning (09:00 UTC) vs. Afternoon (15:00 UTC) at an equal 48-hour post age will reveal whether morning actually outperforms once post-age skew is removed.",
    channel: "linkedin",
    postFormat: "carousel",
    variableName: "posting_time",
    groupALabel: "Morning (09:00 UTC)",
    groupBLabel: "Afternoon (15:00 UTC)",
    primaryMetric: "engagements",
    targetAgeHours: 48,
    minPostsPerGroup: 3,
    posts: [
      // Group A: Morning (09:00 UTC) — 3 older posts measured against FIXTURE_CLOCK_ISO (2026-05-19T21:00:00Z)
      {
        expPostId: "ep_skew_a1",
        groupKey: "A",
        title: "Teaser #1: Why Async Draft Reviews Break in Slack",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-05T09:00:00Z",
        timeSlotLabel: "09:00 UTC",
        postAgeHoursNow: 348,
        lifetimeImpressions: 6420,
        lifetimeEngagements: 156,
        lifetimeClicks: 94,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-06T09:00:00Z", impressions: 2810, engagements: 74, clicks: 41 },
          { ageHours: 48, capturedAt: "2026-05-07T09:00:00Z", impressions: 3920, engagements: 92, clicks: 56 }
        ]
      },
      {
        expPostId: "ep_skew_a2",
        groupKey: "A",
        title: "Teaser #2: Versioned Client Sign-Offs Explained",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-07T09:00:00Z",
        timeSlotLabel: "09:00 UTC",
        postAgeHoursNow: 300,
        lifetimeImpressions: 5890,
        lifetimeEngagements: 138,
        lifetimeClicks: 81,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-08T09:00:00Z", impressions: 2540, engagements: 68, clicks: 39 },
          { ageHours: 48, capturedAt: "2026-05-09T09:00:00Z", impressions: 3610, engagements: 88, clicks: 52 }
        ]
      },
      {
        expPostId: "ep_skew_a3",
        groupKey: "A",
        title: "Teaser #3: Notes 2.0 Beta Checklist for Agencies",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-09T09:00:00Z",
        timeSlotLabel: "09:00 UTC",
        postAgeHoursNow: 252,
        lifetimeImpressions: 6150,
        lifetimeEngagements: 150,
        lifetimeClicks: 89,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-10T09:00:00Z", impressions: 2790, engagements: 76, clicks: 45 },
          { ageHours: 48, capturedAt: "2026-05-11T09:00:00Z", impressions: 4010, engagements: 95, clicks: 59 }
        ]
      },
      // Group B: Afternoon (15:00 UTC) — ALL 3 genuinely published at 15:00:00Z; only 1 has reached 48h!
      {
        expPostId: "ep_skew_b1",
        groupKey: "B",
        title: "Launch Walkthrough: Notes 2.0 in 5 Slides",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-16T15:00:00Z",
        timeSlotLabel: "15:00 UTC",
        postAgeHoursNow: 78,
        lifetimeImpressions: 4480,
        lifetimeEngagements: 108,
        lifetimeClicks: 66,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-17T15:00:00Z", impressions: 3040, engagements: 81, clicks: 49 },
          { ageHours: 48, capturedAt: "2026-05-18T15:00:00Z", impressions: 4180, engagements: 99, clicks: 61 }
        ]
      },
      {
        expPostId: "ep_skew_b2",
        groupKey: "B",
        title: "Notes 2.0 Diff View: Catching Post-Approval Link Edits",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-18T15:00:00Z",
        timeSlotLabel: "15:00 UTC",
        postAgeHoursNow: 30,
        lifetimeImpressions: 2760,
        lifetimeEngagements: 67,
        lifetimeClicks: 38,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-19T15:00:00Z", impressions: 2510, engagements: 61, clicks: 35 }
        ]
      },
      {
        expPostId: "ep_skew_b3",
        groupKey: "B",
        title: "How Harbor Studio Cut Review Cycles to 20 Minutes",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-19T15:00:00Z",
        timeSlotLabel: "15:00 UTC",
        postAgeHoursNow: 6,
        lifetimeImpressions: 1840,
        lifetimeEngagements: 46,
        lifetimeClicks: 24,
        snapshots: []
      }
    ]
  },
  {
    experimentId: "exp_notes_timing_complete",
    campaignId: CAMPAIGN_ID,
    name: "Notes 2.0 Follow-Up — Completed Same-Age Cohort (6 Matched 48h Snapshots)",
    observation:
      "Completed follow-up cohort where all 6 LinkedIn carousels (3 Morning at 09:00 UTC, 3 Afternoon at 15:00 UTC) have reached 48 hours and recorded verified same-age snapshots.",
    hypothesis:
      "Afternoon (15:00 UTC) LinkedIn carousels achieve higher 48-hour engagements than Morning (09:00 UTC) when measured at an identical 48h window.",
    channel: "linkedin",
    postFormat: "carousel",
    variableName: "posting_time",
    groupALabel: "Morning (09:00 UTC)",
    groupBLabel: "Afternoon (15:00 UTC)",
    primaryMetric: "engagements",
    targetAgeHours: 48,
    minPostsPerGroup: 3,
    posts: [
      {
        expPostId: "ep_cmp_a1",
        groupKey: "A",
        title: "Cohort A1: Queue Tag Rules Blueprint",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-11T09:00:00Z",
        timeSlotLabel: "09:00 UTC",
        postAgeHoursNow: 204,
        lifetimeImpressions: 5120,
        lifetimeEngagements: 121,
        lifetimeClicks: 72,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-12T09:00:00Z", impressions: 2650, engagements: 71, clicks: 40 },
          { ageHours: 48, capturedAt: "2026-05-13T09:00:00Z", impressions: 3890, engagements: 91, clicks: 54 }
        ]
      },
      {
        expPostId: "ep_cmp_a2",
        groupKey: "A",
        title: "Cohort A2: Protecting Pinned Launch Posts",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-13T09:00:00Z",
        timeSlotLabel: "09:00 UTC",
        postAgeHoursNow: 156,
        lifetimeImpressions: 4980,
        lifetimeEngagements: 115,
        lifetimeClicks: 68,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-14T09:00:00Z", impressions: 2490, engagements: 66, clicks: 37 },
          { ageHours: 48, capturedAt: "2026-05-15T09:00:00Z", impressions: 3720, engagements: 87, clicks: 51 }
        ]
      },
      {
        expPostId: "ep_cmp_a3",
        groupKey: "A",
        title: "Cohort A3: Client Sign-Off Audit Trail",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-15T09:00:00Z",
        timeSlotLabel: "09:00 UTC",
        postAgeHoursNow: 108,
        lifetimeImpressions: 5340,
        lifetimeEngagements: 128,
        lifetimeClicks: 79,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-16T09:00:00Z", impressions: 2790, engagements: 74, clicks: 44 },
          { ageHours: 48, capturedAt: "2026-05-17T09:00:00Z", impressions: 4050, engagements: 97, clicks: 58 }
        ]
      },
      {
        expPostId: "ep_cmp_b1",
        groupKey: "B",
        title: "Cohort B1: 5-Slide Notes 2.0 Launch Tour",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-11T15:00:00Z",
        timeSlotLabel: "15:00 UTC",
        postAgeHoursNow: 198,
        lifetimeImpressions: 6010,
        lifetimeEngagements: 146,
        lifetimeClicks: 88,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-12T15:00:00Z", impressions: 3290, engagements: 89, clicks: 52 },
          { ageHours: 48, capturedAt: "2026-05-13T15:00:00Z", impressions: 4680, engagements: 114, clicks: 68 }
        ]
      },
      {
        expPostId: "ep_cmp_b2",
        groupKey: "B",
        title: "Cohort B2: Stopping Post-Approval Drift",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-13T15:00:00Z",
        timeSlotLabel: "15:00 UTC",
        postAgeHoursNow: 150,
        lifetimeImpressions: 5840,
        lifetimeEngagements: 139,
        lifetimeClicks: 84,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-14T15:00:00Z", impressions: 3110, engagements: 84, clicks: 49 },
          { ageHours: 48, capturedAt: "2026-05-15T15:00:00Z", impressions: 4510, engagements: 109, clicks: 65 }
        ]
      },
      {
        expPostId: "ep_cmp_b3",
        groupKey: "B",
        title: "Cohort B3: Cross-Channel Preflight Checklist",
        channel: "linkedin",
        postFormat: "carousel",
        publishedAt: "2026-05-15T15:00:00Z",
        timeSlotLabel: "15:00 UTC",
        postAgeHoursNow: 102,
        lifetimeImpressions: 6180,
        lifetimeEngagements: 149,
        lifetimeClicks: 91,
        snapshots: [
          { ageHours: 24, capturedAt: "2026-05-16T15:00:00Z", impressions: 3340, engagements: 91, clicks: 54 },
          { ageHours: 48, capturedAt: "2026-05-17T15:00:00Z", impressions: 4790, engagements: 115, clicks: 70 }
        ]
      }
    ]
  }
];
