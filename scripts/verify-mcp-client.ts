import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/server/app.js";
import { executeGraphql } from "../src/server/graphqlSchema.js";

async function run() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "buffer-mcp-verify-"));
  const dbPath = path.join(tempDir, "workbench.sqlite3");
  const ephemeralPasscode = crypto.randomBytes(12).toString("hex");

  // Boot real local HTTP server with an operator passcode against the shared SQLite DB
  const { app, services } = createApp({ dbPath, reviewerPasscode: ephemeralPasscode });
  const httpServer = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  // GraphQL baseline preview
  const gqlRes = await executeGraphql(
    services,
    `
      mutation Preview($blockedDates: [String!]!) {
        previewQueueReplan(blockedDates: $blockedDates, source: "graphql") {
          previewId
          baseQueueRevision
          moves { postId channel fromDate fromTime toDate toTime }
          unresolved { postId reason }
          preservedPins { postId scheduledDate scheduledTime }
        }
      }
    `,
    { blockedDates: ["2026-05-20"] }
  );
  assert.equal(gqlRes.errors, undefined);
  const gqlPreview = (gqlRes.data as { previewQueueReplan: Record<string, unknown> })
    .previewQueueReplan;

  // Explicitly scrub BUFFER_REVIEWER_PASSCODE from the MCP child process environment!
  const mcpEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== "BUFFER_REVIEWER_PASSCODE") {
      mcpEnv[k] = v;
    }
  }
  mcpEnv.BUFFER_WORKBENCH_DB = dbPath;
  mcpEnv.BUFFER_WORKBENCH_URL = baseUrl;

  const transport = new StdioClientTransport({
    command: "npx",
    args: ["tsx", "src/mcp/server.ts"],
    env: mcpEnv
  });

  const client = new Client({ name: "buffer-mcp-verifier", version: "0.3.0" });
  await client.connect(transport);

  try {
    // 1. Confirm MCP exposes ONLY queue read and preview handoff tools
    const tools = await client.listTools();
    const toolNames = tools.tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, ["list_queue_state", "preview_queue_replan"]);

    // 2. Compute preview via MCP and verify exact parity with GraphQL/UI planner
    const previewCall = await client.callTool({
      name: "preview_queue_replan",
      arguments: { blockedDates: ["2026-05-20"] }
    });
    const textContent = (previewCall.content as Array<{ type: string; text: string }>)[0].text;
    const mcpPreview = JSON.parse(textContent) as {
      previewId: string;
      previewHash: string;
      baseQueueRevision: number;
      source: string;
      moves: Array<Record<string, unknown>>;
      unresolved: Array<Record<string, unknown>>;
      preservedPins: Array<Record<string, unknown>>;
      reviewUrl: string;
    };

    const stripMove = (m: Record<string, unknown>) => ({
      postId: m.postId,
      channel: m.channel,
      fromDate: m.fromDate,
      fromTime: m.fromTime,
      toDate: m.toDate,
      toTime: m.toTime
    });
    assert.equal(mcpPreview.source, "mcp");
    assert.equal(mcpPreview.baseQueueRevision, gqlPreview.baseQueueRevision);
    assert.deepEqual(
      mcpPreview.moves.map(stripMove),
      (gqlPreview.moves as Array<Record<string, unknown>>).map(stripMove)
    );
    assert.equal(mcpPreview.preservedPins.length, 3);
    assert.equal(mcpPreview.reviewUrl, `${baseUrl}/?previewId=${mcpPreview.previewId}`);

    // 3. Confirm fresh page load issues NO reviewer session cookie (preview-only mode)
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.headers.get("set-cookie"), null);

    // 4. Verify unauthenticated approval and Apply both reject without reviewer sign-in
    const directApprove = await fetch(`${baseUrl}/api/reviewer/approve-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        previewId: mcpPreview.previewId,
        expectedPreviewHash: mcpPreview.previewHash,
        expectedBaseQueueRevision: mcpPreview.baseQueueRevision
      })
    });
    assert.equal(directApprove.status, 401);

    const directApply = await fetch(`${baseUrl}/graphql`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `mutation Apply($previewId: String!) {
          applyQueuePreview(previewId: $previewId, approvalId: "apg_forged") { ok errorCode message }
        }`,
        variables: { previewId: mcpPreview.previewId }
      })
    });
    const directApplyJson = (await directApply.json()) as {
      data: { applyQueuePreview: { ok: boolean; errorCode: string } };
    };
    assert.equal(directApplyJson.data.applyQueuePreview.ok, false);
    assert.equal(directApplyJson.data.applyQueuePreview.errorCode, "UNAUTHORIZED_REVIEWER");

    console.log(
      JSON.stringify(
        {
          verified: true,
          mcpTools: toolNames,
          mcpPasscodeScrubbedFromEnv: true,
          mcpPreviewId: mcpPreview.previewId,
          movesMatchedGraphql: mcpPreview.moves.length,
          pinnedPreserved: mcpPreview.preservedPins.length,
          reviewHandoffUrl: mcpPreview.reviewUrl,
          pageLoadIssuesCookie: false,
          unauthenticatedApproveStatus: directApprove.status,
          unauthenticatedGraphqlApplyError: directApplyJson.data.applyQueuePreview.errorCode
        },
        null,
        2
      )
    );
  } finally {
    await client.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    services.wb.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
