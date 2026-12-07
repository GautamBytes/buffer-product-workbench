import type { ChannelId, PreflightFinding } from "../shared/types.js";

/**
 * Small, focused deterministic preflight checks sourced from official Buffer & platform docs.
 * Clearly separates publishing blockers from non-blocking editorial warnings.
 */
export function runChannelPreflight(input: {
  channel: ChannelId;
  caption: string;
  linkUrl: string;
  mediaRef: string;
  altText: string;
}): PreflightFinding[] {
  const findings: PreflightFinding[] = [];
  const caption = input.caption.trim();
  const linkUrl = input.linkUrl.trim();
  const mediaRef = input.mediaRef.trim();
  const altText = input.altText.trim();

  // Official character limits (Buffer docs & platform APIs)
  if (input.channel === "threads" && caption.length > 500) {
    findings.push({
      code: "THREADS_CHAR_LIMIT",
      severity: "blocker",
      field: "caption",
      message: `Threads posts cannot exceed 500 characters (currently ${caption.length}).`,
      sourceDoc: "Threads API / Buffer Threads character limit (500 chars)"
    });
  }

  if (input.channel === "linkedin" && caption.length > 3000) {
    findings.push({
      code: "LINKEDIN_CHAR_LIMIT",
      severity: "blocker",
      field: "caption",
      message: `LinkedIn posts cannot exceed 3,000 characters (currently ${caption.length}).`,
      sourceDoc: "Buffer LinkedIn publishing specification (3,000 chars)"
    });
  }

  if (input.channel === "instagram" && caption.length > 2200) {
    findings.push({
      code: "INSTAGRAM_CAPTION_LIMIT",
      severity: "blocker",
      field: "caption",
      message: `Instagram captions cannot exceed 2,200 characters (currently ${caption.length}).`,
      sourceDoc: "Buffer Instagram publishing specification (2,200 chars)"
    });
  }

  // Instagram feed posts require at least one media asset
  if (input.channel === "instagram" && !mediaRef) {
    findings.push({
      code: "INSTAGRAM_MEDIA_REQUIRED",
      severity: "blocker",
      field: "mediaRef",
      message: "Instagram feed posts require an attached image or video asset before publishing.",
      sourceDoc: "Buffer Instagram API media requirement"
    });
  }

  // Destination link URL syntax check (if supplied)
  if (linkUrl) {
    let validHttps = false;
    try {
      const parsed = new URL(linkUrl);
      validHttps = parsed.protocol === "https:";
    } catch {
      validHttps = false;
    }
    if (!validHttps) {
      findings.push({
        code: "INVALID_LINK_URL",
        severity: "blocker",
        field: "linkUrl",
        message: "Destination link must be a valid https:// URL.",
        sourceDoc: "Buffer link validation"
      });
    }
  }

  // Non-blocking editorial warnings
  if (mediaRef && !altText) {
    findings.push({
      code: "MISSING_ALT_TEXT",
      severity: "warning",
      field: "altText",
      message: "Image attached without alt text. Adding descriptive alt text improves accessibility.",
      sourceDoc: "Buffer accessibility & alt-text guidance"
    });
  }

  if (input.channel === "instagram" && (linkUrl || /https?:\/\//i.test(caption))) {
    findings.push({
      code: "INSTAGRAM_UNCLICKABLE_CAPTION_LINK",
      severity: "warning",
      field: linkUrl ? "linkUrl" : "caption",
      message:
        "Links inside Instagram captions are not clickable. Consider routing readers via Link in Bio / Start Page.",
      sourceDoc: "Buffer Instagram publishing guide"
    });
  }

  if (input.channel === "linkedin" && mediaRef && linkUrl) {
    findings.push({
      code: "LINKEDIN_IMAGE_OVERRIDES_LINK_CARD",
      severity: "warning",
      field: "linkUrl",
      message:
        "Both an image and a link are present on LinkedIn: the uploaded image will render instead of an automatic link preview card.",
      sourceDoc: "Buffer LinkedIn link preview behavior"
    });
  }

  return findings;
}
