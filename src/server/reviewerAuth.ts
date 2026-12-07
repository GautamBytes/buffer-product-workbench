import crypto from "node:crypto";

export const REVIEWER_COOKIE_NAME = "bw_reviewer_session";
export const REVIEWER_CSRF_HEADER = "x-reviewer-csrf";

export interface ReviewerSession {
  sessionId: string;
  reviewerName: string;
  csrfToken: string;
  createdAt: number;
}

export interface ApprovalSignPayload {
  approvalId: string;
  previewId: string;
  previewHash: string;
  baseQueueRevision: number;
  reviewerSessionId: string;
  reviewerName: string;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) result[k] = v;
  }
  return result;
}

function safeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return crypto.timingSafeEqual(bufA, bufB);
}

function sha256Digest(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

/**
 * In-memory reviewer session & HMAC approval-grant authority owned strictly by the HTTP server.
 *
 * Security model:
 * - Ordinary page loads start in preview-only mode with NO reviewer session.
 * - Reviewer sign-in requires an operator-provisioned passcode (BUFFER_REVIEWER_PASSCODE)
 *   verified in constant time server-side; if unset, the workbench stays preview-only.
 * - Neither the passcode, signing secret, nor browser session cookies are ever written to
 *   SQLite, embedded in client bundles, logged, or passed to the standalone MCP process.
 */
export class ReviewerAuthAuthority {
  private readonly signingSecret: Buffer;
  private readonly passcodeDigest: Buffer | null;
  private readonly sessions = new Map<string, ReviewerSession>();

  constructor(options?: { secret?: Buffer; reviewerPasscode?: string | null }) {
    this.signingSecret = options?.secret ?? crypto.randomBytes(32);
    const rawPasscode =
      options?.reviewerPasscode !== undefined
        ? options.reviewerPasscode
        : process.env.BUFFER_REVIEWER_PASSCODE;
    const trimmed = typeof rawPasscode === "string" ? rawPasscode.trim() : "";
    this.passcodeDigest = trimmed.length > 0 ? sha256Digest(trimmed) : null;
  }

  public get isSignInConfigured(): boolean {
    return this.passcodeDigest !== null;
  }

  public verifyOperatorPasscode(candidate: string): boolean {
    if (!this.passcodeDigest || !candidate) return false;
    const candidateDigest = sha256Digest(candidate.trim());
    return crypto.timingSafeEqual(this.passcodeDigest, candidateDigest);
  }

  private signText(text: string): string {
    return crypto.createHmac("sha256", this.signingSecret).update(text).digest("hex");
  }

  public issueBrowserSession(reviewerName = "Alex (Social Manager)"): {
    session: ReviewerSession;
    cookieValue: string;
    setCookieHeader: string;
  } {
    const sessionId = crypto.randomBytes(12).toString("hex");
    const csrfToken = crypto.randomBytes(16).toString("hex");
    const session: ReviewerSession = {
      sessionId,
      reviewerName: reviewerName.trim() || "Reviewer",
      csrfToken,
      createdAt: Date.now()
    };
    this.sessions.set(sessionId, session);
    const sig = this.signText(`session:${sessionId}`);
    const cookieValue = `${sessionId}.${sig}`;
    const setCookieHeader = `${REVIEWER_COOKIE_NAME}=${cookieValue}; Path=/; HttpOnly; SameSite=Strict`;
    return { session, cookieValue, setCookieHeader };
  }

  public revokeSession(cookieHeader: string | undefined): string {
    const session = this.verifyCookieHeader(cookieHeader);
    if (session) {
      this.sessions.delete(session.sessionId);
    }
    return `${REVIEWER_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
  }

  public verifyCookieHeader(cookieHeader: string | undefined): ReviewerSession | null {
    const cookies = parseCookies(cookieHeader);
    const raw = cookies[REVIEWER_COOKIE_NAME];
    if (!raw) return null;
    const dot = raw.indexOf(".");
    if (dot <= 0) return null;
    const sessionId = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const expectedSig = this.signText(`session:${sessionId}`);
    if (!safeHexEqual(sig, expectedSig)) return null;
    return this.sessions.get(sessionId) ?? null;
  }

  public verifyReviewerRequest(
    cookieHeader: string | undefined,
    csrfHeader: string | undefined
  ): ReviewerSession | null {
    const session = this.verifyCookieHeader(cookieHeader);
    if (!session || !csrfHeader) return null;
    if (!safeHexEqual(csrfHeader.trim(), session.csrfToken)) return null;
    return session;
  }

  public signApprovalGrant(payload: ApprovalSignPayload): string {
    const canonical = [
      payload.approvalId,
      payload.previewId,
      payload.previewHash,
      String(payload.baseQueueRevision),
      payload.reviewerSessionId,
      payload.reviewerName
    ].join("|");
    return this.signText(`approval:${canonical}`);
  }

  public verifyApprovalGrant(payload: ApprovalSignPayload, signature: string): boolean {
    const expected = this.signApprovalGrant(payload);
    return safeHexEqual(signature, expected);
  }
}
