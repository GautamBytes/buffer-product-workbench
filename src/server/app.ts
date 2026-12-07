import fs from "node:fs";
import path from "node:path";
import express from "express";
import {
  createServices,
  executeGraphql,
  type WorkbenchServices
} from "./graphqlSchema.js";
import { REVIEWER_CSRF_HEADER, ReviewerAuthAuthority } from "./reviewerAuth.js";

export function createApp(options?: {
  dbPath?: string;
  staticDir?: string;
  reviewerPasscode?: string | null;
}): {
  app: express.Express;
  services: WorkbenchServices;
} {
  const reviewerAuth = new ReviewerAuthAuthority({
    reviewerPasscode: options?.reviewerPasscode
  });
  const services = createServices(options?.dbPath, reviewerAuth);
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.get("/healthz", (_req, res) => {
    const rev = services.planner.getQueueRevision();
    res.status(200).json({
      status: "ok",
      service: "buffer-product-workbench",
      dbPath: services.wb.dbPath,
      queueRevision: rev,
      reviewerSignInConfigured: services.reviewerAuth.isSignInConfigured
    });
  });

  /**
   * Read-only reviewer session status. Never creates a session and never leaks credentials.
   * If the browser already holds a valid HttpOnly reviewer cookie from an explicit sign-in,
   * returns the session's reviewerName and per-session CSRF token so page reloads stay signed in.
   */
  app.get("/api/reviewer/status", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const session = services.reviewerAuth.verifyCookieHeader(req.headers.cookie);
    if (!session) {
      res.status(200).json({
        authenticated: false,
        reviewerName: null,
        csrfToken: null,
        signInConfigured: services.reviewerAuth.isSignInConfigured
      });
      return;
    }
    res.status(200).json({
      authenticated: true,
      reviewerName: session.reviewerName,
      csrfToken: session.csrfToken,
      signInConfigured: services.reviewerAuth.isSignInConfigured
    });
  });

  /**
   * Explicit reviewer sign-in against the operator-provisioned BUFFER_REVIEWER_PASSCODE.
   * Ordinary page loads start in preview-only mode; only callers presenting the valid
   * operator passcode receive an HttpOnly; SameSite=Strict reviewer session cookie + CSRF token.
   */
  app.post("/api/reviewer/sign-in", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!services.reviewerAuth.isSignInConfigured) {
      res.status(503).json({
        ok: false,
        errorCode: "REVIEWER_CREDENTIAL_NOT_CONFIGURED",
        message:
          "Reviewer sign-in is disabled because BUFFER_REVIEWER_PASSCODE is not set on the server. Workbench is running in preview-only mode."
      });
      return;
    }

    const body = req.body as { passcode?: string; reviewerName?: string } | undefined;
    if (!body || typeof body.passcode !== "string" || !body.passcode.trim()) {
      res.status(401).json({
        ok: false,
        errorCode: "INVALID_REVIEWER_CREDENTIAL",
        message: "Reviewer passcode is required."
      });
      return;
    }

    if (!services.reviewerAuth.verifyOperatorPasscode(body.passcode)) {
      res.status(401).json({
        ok: false,
        errorCode: "INVALID_REVIEWER_CREDENTIAL",
        message: "Invalid reviewer passcode."
      });
      return;
    }

    const issued = services.reviewerAuth.issueBrowserSession(
      body.reviewerName?.trim() || "Alex (Social Manager)"
    );
    res.setHeader("Set-Cookie", issued.setCookieHeader);
    res.status(200).json({
      ok: true,
      authenticated: true,
      reviewerName: issued.session.reviewerName,
      csrfToken: issued.session.csrfToken
    });
  });

  app.post("/api/reviewer/sign-out", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const clearCookie = services.reviewerAuth.revokeSession(req.headers.cookie);
    res.setHeader("Set-Cookie", clearCookie);
    res.status(200).json({ ok: true, authenticated: false });
  });

  /**
   * Reviewer-only preview approval endpoint.
   * Requires BOTH a valid server-signed HttpOnly session cookie from explicit reviewer sign-in
   * AND the matching per-session X-Reviewer-CSRF header.
   */
  app.post("/api/reviewer/approve-preview", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const csrfHeader = req.header(REVIEWER_CSRF_HEADER);
    const session = services.reviewerAuth.verifyReviewerRequest(req.headers.cookie, csrfHeader);
    if (!session) {
      res.status(401).json({
        ok: false,
        errorCode: "UNAUTHORIZED_REVIEWER",
        message:
          "Reviewer sign-in required: sign in with the operator reviewer passcode before approving a preview.",
        grant: null,
        conflicts: []
      });
      return;
    }

    const body = req.body as
      | {
          previewId?: string;
          expectedPreviewHash?: string;
          expectedBaseQueueRevision?: number;
          reviewerName?: string;
        }
      | undefined;
    if (
      !body ||
      typeof body.previewId !== "string" ||
      typeof body.expectedPreviewHash !== "string" ||
      typeof body.expectedBaseQueueRevision !== "number"
    ) {
      res.status(400).json({
        ok: false,
        errorCode: "INVALID_REQUEST",
        message: "previewId, expectedPreviewHash, and expectedBaseQueueRevision are required.",
        grant: null,
        conflicts: []
      });
      return;
    }

    const result = services.planner.grantPreviewApproval({
      previewId: body.previewId,
      expectedPreviewHash: body.expectedPreviewHash,
      expectedBaseQueueRevision: body.expectedBaseQueueRevision,
      reviewerSessionId: session.sessionId,
      reviewerName: body.reviewerName?.trim() || session.reviewerName
    });
    res.status(result.ok ? 200 : 409).json(result);
  });

  app.post("/graphql", async (req, res) => {
    try {
      const body = req.body as { query?: string; variables?: Record<string, unknown> } | undefined;
      if (!body || typeof body.query !== "string" || !body.query.trim()) {
        res.status(400).json({ errors: [{ message: "GraphQL query string is required." }] });
        return;
      }
      // Reviewer authority is derived strictly from verified HttpOnly cookie + CSRF header
      // created by explicit reviewer sign-in, never from GraphQL request variables.
      const verifiedReviewer = services.reviewerAuth.verifyReviewerRequest(
        req.headers.cookie,
        req.header(REVIEWER_CSRF_HEADER)
      );
      const result = await executeGraphql(services, body.query, body.variables, {
        reviewerSession: verifiedReviewer
      });
      res.status(200).json(result);
    } catch (err) {
      res.status(500).json({
        errors: [{ message: err instanceof Error ? err.message : "Internal GraphQL error" }]
      });
    }
  });

  app.post("/api/reset", (_req, res) => {
    services.wb.resetToSeed();
    res.status(200).json({ ok: true, queueRevision: services.planner.getQueueRevision() });
  });

  const resolvedStaticDir =
    options?.staticDir ?? path.resolve(process.cwd(), "dist", "client");
  if (fs.existsSync(resolvedStaticDir)) {
    const indexPath = path.join(resolvedStaticDir, "index.html");
    const servePreviewOnlyHtml = (_req: express.Request, res: express.Response) => {
      // Ordinary page loads NEVER issue a reviewer session cookie; app starts in preview-only mode.
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(indexPath);
    };

    app.get("/", servePreviewOnlyHtml);
    app.use(express.static(resolvedStaticDir, { index: false }));
    app.get("/{*splat}", servePreviewOnlyHtml);
  } else {
    app.get("/", (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res
        .status(200)
        .type("html")
        .send(
          "<html><head><title>Buffer Product Workbench API</title></head><body>API running in preview-only mode. Run <code>npm run build</code> for the bundled UI.</body></html>"
        );
    });
  }

  return { app, services };
}
