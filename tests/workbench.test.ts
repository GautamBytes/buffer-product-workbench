import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.js";
import { createServices, executeGraphql } from "../src/server/graphqlSchema.js";
import { REVIEWER_CSRF_HEADER } from "../src/server/reviewerAuth.js";
import { FIXTURE_CLOCK_ISO } from "../src/server/seedData.js";

const tempDirs: string[] = [];

function makeTempDb(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "buffer-wb-test-"));
  tempDirs.push(dir);
  return path.join(dir, "workbench.sqlite3");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("1. Queue Planner: Preview, Stale-Check, Occupied-Slot Undo & Daily-Cap Undo", () => {
  it("replans 3 channels cleanly, rejects stale Apply with zero partial updates, and preserves post-Apply teammate edits on Undo", () => {
    const dbPath = makeTempDb();
    const s1 = createServices(dbPath);
    const { session } = s1.reviewerAuth.issueBrowserSession("Alex");

    const preview = s1.planner.previewReplan({ blockedDates: ["2026-05-20"], source: "ui" });
    expect(preview.moves.length).toBe(3);
    expect(preview.unresolved.length).toBe(0);
    expect(preview.preservedPins.length).toBe(3);
    expect(preview.preservedPins.every((p) => p.scheduledDate === "2026-05-19")).toBe(true);

    // Mint a valid approval grant BEFORE Tab 2 edits the post
    const grant1 = s1.planner.grantPreviewApproval({
      previewId: preview.previewId,
      expectedPreviewHash: preview.previewHash,
      expectedBaseQueueRevision: preview.baseQueueRevision,
      reviewerSessionId: session.sessionId,
      reviewerName: session.reviewerName
    });
    expect(grant1.ok).toBe(true);

    // Teammate edits an affected Wednesday post in Tab 2
    const beforeSnapshot = s1.planner.listPosts().map((p) => ({
      id: p.postId,
      date: p.scheduledDate,
      time: p.scheduledTime
    }));
    s1.planner.updatePost({
      postId: "post_li_product",
      title: "3 Ways Small Teams Review Queues Faster (Teammate Edit)",
      updatedBy: "Sam (Tab 2)"
    });

    // Apply with the now-stale preview & approval must reject with zero partial writes
    const staleResult = s1.planner.applyPreview({
      previewId: preview.previewId,
      approvalId: grant1.grant!.approvalId,
      reviewerSessionId: session.sessionId
    });
    expect(staleResult.ok).toBe(false);
    expect(staleResult.errorCode).toBe("STALE_PREVIEW");
    expect(staleResult.conflicts.length).toBe(1);
    expect(staleResult.conflicts[0].postId).toBe("post_li_product");

    const afterStale = s1.planner.listPosts().map((p) => ({
      id: p.postId,
      date: p.scheduledDate,
      time: p.scheduledTime
    }));
    expect(afterStale).toEqual(beforeSnapshot);

    // Refresh preview against rev #2, approve, apply atomically
    const freshPreview = s1.planner.previewReplan({ blockedDates: ["2026-05-20"], source: "ui" });
    const grant2 = s1.planner.grantPreviewApproval({
      previewId: freshPreview.previewId,
      expectedPreviewHash: freshPreview.previewHash,
      expectedBaseQueueRevision: freshPreview.baseQueueRevision,
      reviewerSessionId: session.sessionId,
      reviewerName: session.reviewerName
    });
    expect(grant2.ok).toBe(true);

    const applied = s1.planner.applyPreview({
      previewId: freshPreview.previewId,
      approvalId: grant2.grant!.approvalId,
      reviewerSessionId: session.sessionId
    });
    expect(applied.ok).toBe(true);
    expect(applied.batch).not.toBeNull();

    // Teammate edits ONE moved post AFTER Apply -> Undo restores the other 2 and preserves this edit
    s1.planner.updatePost({
      postId: "post_ig_bts",
      title: "Design BTS (Post-Apply Teammate Copy Polish)",
      updatedBy: "Riley (Post-Apply)"
    });
    const postIgBeforeUndo = s1.planner.getPost("post_ig_bts")!;

    const undoRes = s1.planner.undoAppliedBatch(applied.batch!.batchId);
    expect(undoRes.ok).toBe(true);
    expect(undoRes.partial).toBe(true);
    expect(undoRes.restoredPostIds).toContain("post_li_product");
    expect(undoRes.restoredPostIds).toContain("post_th_story");
    expect(undoRes.restoredPostIds).not.toContain("post_ig_bts");
    expect(undoRes.conflicts.length).toBe(1);
    expect(undoRes.conflicts[0].postId).toBe("post_ig_bts");
    expect(s1.planner.getPost("post_ig_bts")!.scheduledDate).toBe(postIgBeforeUndo.scheduledDate);
    s1.wb.close();
  });

  it("prevents Undo from double-booking a vacated slot when another Instagram post moved into it (Codex regression)", () => {
    const dbPath = makeTempDb();
    const services = createServices(dbPath);
    const { session } = services.reviewerAuth.issueBrowserSession("Alex");

    // 1. Replan blocking Wed May 20 -> moves post_ig_bts out of Wed May 20 10:00 to Thu May 21 10:00
    const preview = services.planner.previewReplan({ blockedDates: ["2026-05-20"], source: "ui" });
    const grant = services.planner.grantPreviewApproval({
      previewId: preview.previewId,
      expectedPreviewHash: preview.previewHash,
      expectedBaseQueueRevision: preview.baseQueueRevision,
      reviewerSessionId: session.sessionId,
      reviewerName: session.reviewerName
    });
    const applied = services.planner.applyPreview({
      previewId: preview.previewId,
      approvalId: grant.grant!.approvalId,
      reviewerSessionId: session.sessionId
    });
    expect(applied.ok).toBe(true);
    expect(services.planner.getPost("post_ig_bts")!.scheduledDate).toBe("2026-05-21");
    expect(services.planner.getPost("post_ig_bts")!.scheduledTime).toBe("10:00");

    // 2. Move a DIFFERENT Instagram post (post_ig_tips) into the vacated Wed May 20 10:00 slot
    services.planner.updatePost({
      postId: "post_ig_tips",
      scheduledDate: "2026-05-20",
      scheduledTime: "10:00",
      updatedBy: "Teammate"
    });

    // 3. Click Undo -> must NOT double-book Wed May 20 10:00! Preserve BOTH IG posts and restore LI & TH.
    const undoRes = services.planner.undoAppliedBatch(applied.batch!.batchId);
    expect(undoRes.ok).toBe(true);
    expect(undoRes.partial).toBe(true);
    expect(undoRes.restoredPostIds).toEqual(
      expect.arrayContaining(["post_li_product", "post_th_story"])
    );
    expect(undoRes.restoredPostIds).not.toContain("post_ig_bts");
    expect(undoRes.conflicts.length).toBe(1);
    expect(undoRes.conflicts[0].postId).toBe("post_ig_bts");
    expect(undoRes.conflicts[0].reason).toContain("occupied");
    expect(undoRes.conflicts[0].reason).toContain("post_ig_tips");

    // Verify there is EXACTLY ONE Instagram post in Wed May 20 10:00
    const wedTenIgPosts = services.planner
      .listPosts()
      .filter(
        (p) =>
          p.channel === "instagram" &&
          p.scheduledDate === "2026-05-20" &&
          p.scheduledTime === "10:00"
      );
    expect(wedTenIgPosts.length).toBe(1);
    expect(wedTenIgPosts[0].postId).toBe("post_ig_tips");
    expect(services.planner.getPost("post_ig_bts")!.scheduledDate).toBe("2026-05-21");

    services.wb.close();
  });

  it("prevents Undo from exceeding the channel's persisted daily cap on the target restoration day", () => {
    const dbPath = makeTempDb();
    const services = createServices(dbPath);
    const { session } = services.reviewerAuth.issueBrowserSession("Alex");

    const preview = services.planner.previewReplan({ blockedDates: ["2026-05-20"], source: "ui" });
    const grant = services.planner.grantPreviewApproval({
      previewId: preview.previewId,
      expectedPreviewHash: preview.previewHash,
      expectedBaseQueueRevision: preview.baseQueueRevision,
      reviewerSessionId: session.sessionId,
      reviewerName: session.reviewerName
    });
    const applied = services.planner.applyPreview({
      previewId: preview.previewId,
      approvalId: grant.grant!.approvalId,
      reviewerSessionId: session.sessionId
    });
    expect(applied.ok).toBe(true);

    // Set persisted Instagram daily cap to 1/d and move post_ig_tips onto Wed May 20 at a DIFFERENT time (16:00)
    services.planner.updateChannelRule("instagram", 1);
    services.planner.updatePost({
      postId: "post_ig_tips",
      scheduledDate: "2026-05-20",
      scheduledTime: "16:00",
      updatedBy: "Teammate"
    });

    const undoRes = services.planner.undoAppliedBatch(applied.batch!.batchId);
    expect(undoRes.partial).toBe(true);
    expect(undoRes.conflicts.some((c) => c.postId === "post_ig_bts" && c.reason.includes("daily cap"))).toBe(
      true
    );
    const wedIgPosts = services.planner
      .listPosts()
      .filter((p) => p.channel === "instagram" && p.scheduledDate === "2026-05-20");
    expect(wedIgPosts.length).toBe(1);
    services.wb.close();
  });

  it("leaves posts explicitly unresolved when blocking dates make tag rules impossible to satisfy", () => {
    const dbPath = makeTempDb();
    const services = createServices(dbPath);
    const preview = services.planner.previewReplan({
      blockedDates: ["2026-05-20", "2026-05-21"],
      dailyCapOverrides: { linkedin: 1 }
    });
    expect(preview.unresolved.length).toBeGreaterThanOrEqual(2);
    const unresolvedIds = preview.unresolved.map((u) => u.postId);
    expect(unresolvedIds).toContain("post_th_story");
    expect(unresolvedIds).toContain("post_li_story");
    services.wb.close();
  });
});

describe("2. Authenticated Reviewer Sign-In & Single-Use Grant Boundary (HTTP + GraphQL)", () => {
  it("runs cleanly in preview-only mode when BUFFER_REVIEWER_PASSCODE is unset", async () => {
    const dbPath = makeTempDb();
    const { app, services } = createApp({ dbPath, reviewerPasscode: null });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const homeRes = await fetch(`${baseUrl}/`);
      expect(homeRes.status).toBe(200);
      expect(homeRes.headers.get("set-cookie")).toBeNull();

      const statusRes = await fetch(`${baseUrl}/api/reviewer/status`);
      const statusJson = (await statusRes.json()) as {
        authenticated: boolean;
        signInConfigured: boolean;
      };
      expect(statusJson.authenticated).toBe(false);
      expect(statusJson.signInConfigured).toBe(false);

      // Fresh visitor can still create a preview in preview-only mode
      const prevRes = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `mutation { previewQueueReplan(blockedDates: ["2026-05-20"]) { previewId previewHash baseQueueRevision } }`
        })
      });
      const prevJson = (await prevRes.json()) as {
        data: { previewQueueReplan: { previewId: string; previewHash: string; baseQueueRevision: number } };
      };
      expect(prevJson.data.previewQueueReplan.previewId).toMatch(/^prev_/);

      // Sign-in reports 503 when credential is unset; approve & apply are denied
      const signInRes = await fetch(`${baseUrl}/api/reviewer/sign-in`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewerName: "Alex", passcode: "anything" })
      });
      expect(signInRes.status).toBe(503);

      const approveRes = await fetch(`${baseUrl}/api/reviewer/approve-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          previewId: prevJson.data.previewQueueReplan.previewId,
          expectedPreviewHash: prevJson.data.previewQueueReplan.previewHash,
          expectedBaseQueueRevision: prevJson.data.previewQueueReplan.baseQueueRevision
        })
      });
      expect(approveRes.status).toBe(401);

      const applyRes = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `mutation($id: String!) { applyQueuePreview(previewId: $id) { ok errorCode } }`,
          variables: { id: prevJson.data.previewQueueReplan.previewId }
        })
      });
      const applyJson = (await applyRes.json()) as {
        data: { applyQueuePreview: { ok: boolean; errorCode: string } };
      };
      expect(applyJson.data.applyQueuePreview.ok).toBe(false);
      expect(applyJson.data.applyQueuePreview.errorCode).toBe("UNAUTHORIZED_REVIEWER");
      expect(services.planner.getQueueRevision()).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      services.wb.close();
    }
  });

  it("denies fresh visitors until sign-in, blocks cross-session/stale/forged/reused grants, and applies once after valid sign-in", async () => {
    const dbPath = makeTempDb();
    const operatorPasscode = crypto.randomBytes(12).toString("hex");
    const { app, services } = createApp({ dbPath, reviewerPasscode: operatorPasscode });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const signInSession = async (reviewerName: string, passcode: string) => {
      const res = await fetch(`${baseUrl}/api/reviewer/sign-in`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewerName, passcode })
      });
      const setCookie = res.headers.get("set-cookie") ?? "";
      const body = (await res.json()) as { ok: boolean; errorCode?: string; csrfToken?: string };
      return {
        status: res.status,
        setCookie,
        body,
        headers: {
          "Content-Type": "application/json",
          Cookie: setCookie.split(";")[0],
          [REVIEWER_CSRF_HEADER]: body.csrfToken ?? ""
        }
      };
    };

    try {
      // 1. Fresh visitor opens the app: NO reviewer cookie is issued automatically!
      const pageRes = await fetch(`${baseUrl}/`);
      expect(pageRes.status).toBe(200);
      expect(pageRes.headers.get("set-cookie")).toBeNull();

      // Fresh visitor CAN create a preview
      const prev1Res = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `mutation { previewQueueReplan(blockedDates: ["2026-05-20"]) { previewId previewHash baseQueueRevision } }`
        })
      });
      const preview1 = (
        (await prev1Res.json()) as {
          data: { previewQueueReplan: { previewId: string; previewHash: string; baseQueueRevision: number } };
        }
      ).data.previewQueueReplan;

      // 2. Server denies reviewer approval and Apply before sign-in
      const unauthApprove = await fetch(`${baseUrl}/api/reviewer/approve-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          previewId: preview1.previewId,
          expectedPreviewHash: preview1.previewHash,
          expectedBaseQueueRevision: preview1.baseQueueRevision
        })
      });
      expect(unauthApprove.status).toBe(401);

      const unauthApply = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `mutation($id: String!) { applyQueuePreview(previewId: $id, approvalId: "apg_none") { ok errorCode } }`,
          variables: { id: preview1.previewId }
        })
      });
      const unauthApplyJson = (await unauthApply.json()) as {
        data: { applyQueuePreview: { ok: boolean; errorCode: string } };
      };
      expect(unauthApplyJson.data.applyQueuePreview.ok).toBe(false);
      expect(unauthApplyJson.data.applyQueuePreview.errorCode).toBe("UNAUTHORIZED_REVIEWER");

      // Wrong passcode fails sign-in cleanly
      const badSignIn = await signInSession("Attacker", "wrong-passcode");
      expect(badSignIn.status).toBe(401);
      expect(badSignIn.setCookie).toBe("");

      // 3. Two distinct reviewers sign in with the operator passcode
      const reviewerA = await signInSession("Alex (Reviewer A)", operatorPasscode);
      expect(reviewerA.status).toBe(200);
      expect(reviewerA.setCookie).toContain("HttpOnly");
      expect(reviewerA.setCookie).toContain("SameSite=Strict");

      const reviewerB = await signInSession("Morgan (Reviewer B)", operatorPasscode);
      expect(reviewerB.status).toBe(200);
      expect(reviewerB.headers.Cookie).not.toBe(reviewerA.headers.Cookie);

      // 4. Signed-in reviewer still cannot Apply with missing or SQLite-tampered approval
      const missingRes = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: reviewerA.headers,
        body: JSON.stringify({
          query: `mutation($id: String!) { applyQueuePreview(previewId: $id) { ok errorCode } }`,
          variables: { id: preview1.previewId }
        })
      });
      expect(
        ((await missingRes.json()) as { data: { applyQueuePreview: { errorCode: string } } }).data
          .applyQueuePreview.errorCode
      ).toBe("APPROVAL_REQUIRED");

      services.wb.db
        .prepare(
          `INSERT INTO preview_approvals (
            approval_id, preview_id, preview_hash, base_queue_revision,
            reviewer_session_id, reviewer_name, hmac_signature, created_at, consumed_at
          ) VALUES ('apg_tampered', ?, ?, ?, 'fake', 'Attacker', '0000', '2026-05-19T00:00:00Z', NULL)`
        )
        .run(preview1.previewId, preview1.previewHash, preview1.baseQueueRevision);
      const tamperedRes = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: reviewerA.headers,
        body: JSON.stringify({
          query: `mutation($id: String!) { applyQueuePreview(previewId: $id, approvalId: "apg_tampered") { ok errorCode } }`,
          variables: { id: preview1.previewId }
        })
      });
      expect(
        ((await tamperedRes.json()) as { data: { applyQueuePreview: { errorCode: string } } }).data
          .applyQueuePreview.errorCode
      ).toBe("INVALID_APPROVAL");

      // 5. Reviewer A mints a valid grant for preview1 -> Reviewer B CANNOT use Reviewer A's grant!
      const grant1Res = await fetch(`${baseUrl}/api/reviewer/approve-preview`, {
        method: "POST",
        headers: reviewerA.headers,
        body: JSON.stringify({
          previewId: preview1.previewId,
          expectedPreviewHash: preview1.previewHash,
          expectedBaseQueueRevision: preview1.baseQueueRevision,
          reviewerName: "Alex (Reviewer A)"
        })
      });
      expect(grant1Res.status).toBe(200);
      const grant1Id = (
        (await grant1Res.json()) as { ok: boolean; grant: { approvalId: string } }
      ).grant.approvalId;

      const crossSessionApply = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: reviewerB.headers,
        body: JSON.stringify({
          query: `mutation($id: String!, $apg: String!) { applyQueuePreview(previewId: $id, approvalId: $apg) { ok errorCode } }`,
          variables: { id: preview1.previewId, apg: grant1Id }
        })
      });
      const crossJson = (await crossSessionApply.json()) as {
        data: { applyQueuePreview: { ok: boolean; errorCode: string } };
      };
      expect(crossJson.data.applyQueuePreview.ok).toBe(false);
      expect(crossJson.data.applyQueuePreview.errorCode).toBe("UNAUTHORIZED_REVIEWER");
      expect(services.planner.getQueueRevision()).toBe(1);

      // 6. Teammate edits a post -> Reviewer A's grant1 for preview1 is rejected as STALE_PREVIEW (0 writes!)
      services.planner.updatePost({
        postId: "post_li_product",
        title: "3 Ways Small Teams Review Queues Faster (Concurrent Edit)",
        updatedBy: "Teammate"
      });
      expect(services.planner.getQueueRevision()).toBe(2);
      const staleApply = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: reviewerA.headers,
        body: JSON.stringify({
          query: `mutation($id: String!, $apg: String!) { applyQueuePreview(previewId: $id, approvalId: $apg) { ok errorCode } }`,
          variables: { id: preview1.previewId, apg: grant1Id }
        })
      });
      const staleJson = (await staleApply.json()) as {
        data: { applyQueuePreview: { ok: boolean; errorCode: string } };
      };
      expect(staleJson.data.applyQueuePreview.ok).toBe(false);
      expect(staleJson.data.applyQueuePreview.errorCode).toBe("STALE_PREVIEW");
      expect(services.planner.getQueueRevision()).toBe(2);

      // 7. Reviewer A refreshes preview at rev #2, approves, applies once -> succeeds (rev #3)
      const prev2Res = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: reviewerA.headers,
        body: JSON.stringify({
          query: `mutation { previewQueueReplan(blockedDates: ["2026-05-20"]) { previewId previewHash baseQueueRevision } }`
        })
      });
      const preview2 = (
        (await prev2Res.json()) as {
          data: { previewQueueReplan: { previewId: string; previewHash: string; baseQueueRevision: number } };
        }
      ).data.previewQueueReplan;

      const grant2Res = await fetch(`${baseUrl}/api/reviewer/approve-preview`, {
        method: "POST",
        headers: reviewerA.headers,
        body: JSON.stringify({
          previewId: preview2.previewId,
          expectedPreviewHash: preview2.previewHash,
          expectedBaseQueueRevision: preview2.baseQueueRevision,
          reviewerName: "Alex (Reviewer A)"
        })
      });
      expect(grant2Res.status).toBe(200);
      const grant2Id = (
        (await grant2Res.json()) as { ok: boolean; grant: { approvalId: string } }
      ).grant.approvalId;

      const applyOk = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: reviewerA.headers,
        body: JSON.stringify({
          query: `mutation($id: String!, $apg: String!) { applyQueuePreview(previewId: $id, approvalId: $apg) { ok errorCode newQueueRevision } }`,
          variables: { id: preview2.previewId, apg: grant2Id }
        })
      });
      const applyOkJson = (await applyOk.json()) as {
        data: { applyQueuePreview: { ok: boolean; newQueueRevision: number } };
      };
      expect(applyOkJson.data.applyQueuePreview.ok).toBe(true);
      expect(applyOkJson.data.applyQueuePreview.newQueueRevision).toBe(3);

      // 8. Reusing grant2 is rejected with APPROVAL_ALREADY_USED without modifying the queue
      const replayRes = await fetch(`${baseUrl}/graphql`, {
        method: "POST",
        headers: reviewerA.headers,
        body: JSON.stringify({
          query: `mutation($id: String!, $apg: String!) { applyQueuePreview(previewId: $id, approvalId: $apg) { ok errorCode } }`,
          variables: { id: preview2.previewId, apg: grant2Id }
        })
      });
      const replayJson = (await replayRes.json()) as {
        data: { applyQueuePreview: { ok: boolean; errorCode: string } };
      };
      expect(replayJson.data.applyQueuePreview.ok).toBe(false);
      expect(replayJson.data.applyQueuePreview.errorCode).toBe("APPROVAL_ALREADY_USED");
      expect(services.planner.getQueueRevision()).toBe(3);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      services.wb.close();
    }
  });
});

describe("3. Campaign Review with Versioned Approvals + Preflight", () => {
  it("invalidates only LinkedIn on link edit, blocks stale approvals, and enforces preflight blockers", () => {
    const dbPath = makeTempDb();
    const services = createServices(dbPath);

    const initialPkg = services.campaignReview.getCampaignPackage();
    for (const v of initialPkg.variants) {
      const res = services.campaignReview.approveVariant({
        variantId: v.variantId,
        expectedVersion: v.variantVersion,
        expectedPayloadHash: v.payloadHash,
        reviewerName: "Maya Lin"
      });
      expect(res.ok).toBe(true);
    }

    const approvedPkg = services.campaignReview.getCampaignPackage();
    const oldLi = approvedPkg.variants.find((v) => v.channel === "linkedin")!;
    const oldIg = approvedPkg.variants.find((v) => v.channel === "instagram")!;
    const oldTh = approvedPkg.variants.find((v) => v.channel === "threads")!;

    services.campaignReview.updateVariant({
      variantId: oldLi.variantId,
      linkUrl: "https://buffer.example/blog/notes-2-launch?utm_campaign=notes2_q2",
      updatedBy: "Jordan"
    });

    const afterEdit = services.campaignReview.getCampaignPackage();
    const newLi = afterEdit.variants.find((v) => v.channel === "linkedin")!;
    const newIg = afterEdit.variants.find((v) => v.channel === "instagram")!;
    const newTh = afterEdit.variants.find((v) => v.channel === "threads")!;

    expect(newLi.approvalStatus).toBe("NEEDS_REAPPROVAL");
    expect(newLi.diffsSinceApproval[0].field).toBe("linkUrl");
    expect(newIg.approvalStatus).toBe("APPROVED");
    expect(newIg.approvedPayloadHash).toBe(oldIg.approvedPayloadHash);
    expect(newTh.approvalStatus).toBe("APPROVED");
    expect(newTh.approvedPayloadHash).toBe(oldTh.approvedPayloadHash);

    // Stale approval rejected
    const staleApprove = services.campaignReview.approveVariant({
      variantId: newLi.variantId,
      expectedVersion: oldLi.variantVersion,
      expectedPayloadHash: oldLi.payloadHash,
      reviewerName: "Maya Lin"
    });
    expect(staleApprove.ok).toBe(false);
    expect(staleApprove.errorCode).toBe("STALE_REVIEW_VERSION");

    // Current v2 approves cleanly
    const freshApprove = services.campaignReview.approveVariant({
      variantId: newLi.variantId,
      expectedVersion: newLi.variantVersion,
      expectedPayloadHash: newLi.payloadHash,
      reviewerName: "Maya Lin"
    });
    expect(freshApprove.ok).toBe(true);

    // Preflight blocker (>500 chars on Threads) blocks approval
    const overLimitTh = services.campaignReview.updateVariant({
      variantId: newTh.variantId,
      caption: "A".repeat(520),
      updatedBy: "Jordan"
    });
    expect(overLimitTh.hasBlockers).toBe(true);
    const blockedApprove = services.campaignReview.approveVariant({
      variantId: overLimitTh.variantId,
      expectedVersion: overLimitTh.variantVersion,
      expectedPayloadHash: overLimitTh.payloadHash,
      reviewerName: "Maya Lin"
    });
    expect(blockedApprove.ok).toBe(false);
    expect(blockedApprove.errorCode).toBe("PREFLIGHT_BLOCKER");
    services.wb.close();
  });
});

describe("4. Content Experiments: Consistent Clock, Timestamp Validation, Mislabeled Groups & Invalid Snapshots", () => {
  it("uses one consistent fixture clock, verifies Group A/B publish times, and preserves both demo outcomes", () => {
    const dbPath = makeTempDb();
    const services = createServices(dbPath);
    const clockMs = Date.parse(FIXTURE_CLOCK_ISO);

    const skewed = services.experiments.evaluateExperiment("exp_notes_timing_skewed");
    expect(skewed.evaluationNowIso).toBe(FIXTURE_CLOCK_ISO);
    expect(skewed.verdict).toBe("INCONCLUSIVE");
    expect(skewed.groupA.comparableCount).toBe(3);
    expect(skewed.groupB.comparableCount).toBe(1);
    expect(skewed.groupB.missingTargetSnapshotCount).toBe(2);
    expect(skewed.groupB.mislabeledTimeGroupCount).toBe(0);

    // Confirm EVERY Group A post publishes at 09:00 UTC and EVERY Group B post publishes at 15:00 UTC
    for (const p of skewed.posts) {
      expect(p.timeGroupValid).toBe(true);
      expect(p.timeSlotLabel).toBe(p.groupKey === "A" ? "09:00 UTC" : "15:00 UTC");
      const expectedAge = Math.round(((clockMs - Date.parse(p.publishedAt)) / 3_600_000) * 10) / 10;
      expect(p.postAgeHoursNow).toBe(expectedAge);
      if (p.targetAgeSnapshot) {
        expect(p.targetAgeSnapshot.actualAgeHours).toBe(48);
        expect(p.targetAgeSnapshot.validForTargetWindow).toBe(true);
      }
    }

    const complete = services.experiments.evaluateExperiment("exp_notes_timing_complete");
    expect(complete.verdict).toBe("OBSERVED_DIFFERENCE");
    expect(complete.groupA.comparableCount).toBe(3);
    expect(complete.groupB.comparableCount).toBe(3);
    expect(complete.groupB.sameAgeAvgMetric!).toBeGreaterThan(complete.groupA.sameAgeAvgMetric!);
    expect(complete.causationDisclaimer.toLowerCase()).toContain("not proof");
    services.wb.close();
  });

  it("excludes mislabeled time-group posts, invalid 48h snapshot timestamps, and incomparable formats", () => {
    const dbPath = makeTempDb();
    const services = createServices(dbPath);
    const baseline = services.experiments.evaluateExperiment("exp_notes_timing_complete");

    // 1. Mislabeled time group: assigned to Group B (Afternoon 15:00 UTC) but published at 09:00 UTC!
    services.wb.db
      .prepare(
        `INSERT INTO experiment_posts (
          exp_post_id, experiment_id, group_key, title, channel, post_format, published_at,
          time_slot_label, post_age_hours_now, lifetime_impressions, lifetime_engagements, lifetime_clicks
        ) VALUES ('ep_mislabeled', 'exp_notes_timing_complete', 'B', 'Mislabeled Morning Post in Group B', 'linkedin', 'carousel', '2026-05-12T09:00:00Z', '15:00 UTC', 180, 9999, 999, 500)`
      )
      .run();
    services.wb.db
      .prepare(
        `INSERT INTO metric_snapshots (snapshot_id, exp_post_id, age_hours, captured_at, impressions, engagements, clicks)
         VALUES ('snap_mislabeled_48h', 'ep_mislabeled', 48, '2026-05-14T09:00:00Z', 9999, 999, 500)`
      )
      .run();

    // 2. Invalid 48h snapshot timestamp: declares age_hours=48, but capturedAt - publishedAt is only 12h!
    services.wb.db
      .prepare(
        `INSERT INTO experiment_posts (
          exp_post_id, experiment_id, group_key, title, channel, post_format, published_at,
          time_slot_label, post_age_hours_now, lifetime_impressions, lifetime_engagements, lifetime_clicks
        ) VALUES ('ep_bad_snap', 'exp_notes_timing_complete', 'B', 'Bogus 48h Snapshot Post', 'linkedin', 'carousel', '2026-05-12T15:00:00Z', '15:00 UTC', 174, 8888, 888, 400)`
      )
      .run();
    services.wb.db
      .prepare(
        `INSERT INTO metric_snapshots (snapshot_id, exp_post_id, age_hours, captured_at, impressions, engagements, clicks)
         VALUES ('snap_bad_48h', 'ep_bad_snap', 48, '2026-05-13T03:00:00Z', 8888, 888, 400)`
      )
      .run();

    // 3. Incomparable format (single_image instead of carousel)
    services.wb.db
      .prepare(
        `INSERT INTO experiment_posts (
          exp_post_id, experiment_id, group_key, title, channel, post_format, published_at,
          time_slot_label, post_age_hours_now, lifetime_impressions, lifetime_engagements, lifetime_clicks
        ) VALUES ('ep_incomp', 'exp_notes_timing_complete', 'B', 'Wrong Format Post', 'linkedin', 'single_image', '2026-05-12T15:00:00Z', '15:00 UTC', 174, 7777, 777, 300)`
      )
      .run();
    services.wb.db
      .prepare(
        `INSERT INTO metric_snapshots (snapshot_id, exp_post_id, age_hours, captured_at, impressions, engagements, clicks)
         VALUES ('snap_incomp_48h', 'ep_incomp', 48, '2026-05-14T15:00:00Z', 7777, 777, 300)`
      )
      .run();

    const evaluated = services.experiments.evaluateExperiment("exp_notes_timing_complete");
    expect(evaluated.groupB.mislabeledTimeGroupCount).toBe(1);
    expect(evaluated.groupB.invalidTargetSnapshotCount).toBe(1);
    expect(evaluated.groupB.incomparableFormatCount).toBe(1);
    // None of the three corrupted outliers (999 / 888 / 777) may pollute the verified 48h average!
    expect(evaluated.groupB.sameAgeAvgMetric).toBe(baseline.groupB.sameAgeAvgMetric);

    const mislabeled = evaluated.posts.find((p) => p.expPostId === "ep_mislabeled")!;
    expect(mislabeled.timeGroupValid).toBe(false);
    expect(mislabeled.exclusionReason).toContain("Mislabeled time group");

    const badSnap = evaluated.posts.find((p) => p.expPostId === "ep_bad_snap")!;
    expect(badSnap.targetAgeSnapshot).toBeNull();
    expect(badSnap.exclusionReason).toContain("Invalid 48h snapshot timestamp");
    expect(badSnap.exclusionReason).toContain("12h");

    // Plan Next Trial hands a PENDING preview to Queue Planner
    const trialPreview = services.experiments.planNextTrialInQueue("exp_notes_timing_skewed");
    expect(trialPreview.source).toBe("experiment");
    expect(trialPreview.status).toBe("PENDING");
    expect(trialPreview.moves.length).toBe(2);
    services.wb.close();
  });
});

describe("5. Real Local MCP Server: Preview-Only Scope & Planner Parity", () => {
  it("exposes only preview/read tools, matches GraphQL planner identically, and hands off preview to UI", async () => {
    const dbPath = makeTempDb();
    const services = createServices(dbPath);

    const gqlRes = await executeGraphql(
      services,
      `mutation { previewQueueReplan(blockedDates: ["2026-05-20"], source: "graphql") {
        baseQueueRevision moves { postId channel toDate toTime } preservedPins { postId }
      } }`
    );
    expect(gqlRes.errors).toBeUndefined();
    const gqlPreview = (gqlRes.data as { previewQueueReplan: Record<string, unknown> })
      .previewQueueReplan;

    // Explicitly scrub BUFFER_REVIEWER_PASSCODE from the MCP child process environment
    const mcpEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined && k !== "BUFFER_REVIEWER_PASSCODE") {
        mcpEnv[k] = v;
      }
    }
    mcpEnv.BUFFER_WORKBENCH_DB = dbPath;
    mcpEnv.BUFFER_WORKBENCH_URL = "http://127.0.0.1:4173";

    const transport = new StdioClientTransport({
      command: "npx",
      args: ["tsx", "src/mcp/server.ts"],
      env: mcpEnv
    });
    const client = new Client({ name: "vitest-mcp-client", version: "0.2.0" });
    await client.connect(transport);

    try {
      // MCP strictly exposes ONLY read & preview tools (no apply or approval grant tools!)
      const listed = await client.listTools();
      expect(listed.tools.map((t) => t.name).sort()).toEqual([
        "list_queue_state",
        "preview_queue_replan"
      ]);

      const previewRes = await client.callTool({
        name: "preview_queue_replan",
        arguments: { blockedDates: ["2026-05-20"] }
      });
      const mcpPreview = JSON.parse(
        (previewRes.content as Array<{ type: string; text: string }>)[0].text
      ) as {
        previewId: string;
        previewHash: string;
        baseQueueRevision: number;
        moves: Array<{ postId: string; channel: string; toDate: string; toTime: string }>;
        preservedPins: Array<{ postId: string }>;
        reviewUrl: string;
      };

      expect(mcpPreview.baseQueueRevision).toBe(gqlPreview.baseQueueRevision);
      expect(
        mcpPreview.moves.map(({ postId, channel, toDate, toTime }) => ({
          postId,
          channel,
          toDate,
          toTime
        }))
      ).toEqual(gqlPreview.moves);
      expect(mcpPreview.preservedPins.length).toBe(3);
      expect(services.planner.getPreview(mcpPreview.previewId)?.previewHash).toBe(
        mcpPreview.previewHash
      );
    } finally {
      await client.close();
      services.wb.close();
    }
  }, 20000);
});

it("skips a full day even if its daily cap exceeds the number of unique slots", () => {
  const { wb, planner } = createServices(makeTempDb());
  try {
    const reserve = wb.db.prepare(
      "INSERT INTO posts(post_id,channel,title,caption,tag,scheduled_date,scheduled_time,pinned,updated_at) VALUES (?, 'linkedin','Pinned','Pinned','launch','2026-05-21',?,1,'2026-05-19')"
    );
    for (const t of ["09:00","15:00","11:00","13:00","17:00","16:30"]) reserve.run("pin_"+t,t);
    const plan = planner.previewReplan({ blockedDates: ["2026-05-20"], dailyCapOverrides: {linkedin: 10} });
    expect(plan.moves.find(m => m.postId === "post_li_product")?.toDate).toBe("2026-05-22");
  } finally {
    wb.close();
  }
});
