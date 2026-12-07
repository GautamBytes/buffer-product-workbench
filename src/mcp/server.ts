import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { WorkbenchDatabase } from "../server/db.js";
import { QueuePlannerService } from "../server/queuePlanner.js";
import type { ChannelId } from "../shared/types.js";

const WORKBENCH_URL = process.env.BUFFER_WORKBENCH_URL ?? "http://127.0.0.1:4173";

/**
 * Local stdio MCP server strictly limited to read-only queue inspection and preview handoff.
 * Intentionally holds NO ReviewerAuthAuthority, NO signing secret, NO apply tool, and NO
 * approval-grant capability — Apply can only be authorized by an authenticated human reviewer
 * in the workbench browser UI.
 */
export function createQueuePlannerMcpServer(dbPath?: string) {
  const wb = new WorkbenchDatabase(dbPath);
  // Deliberately omit ReviewerAuthAuthority: MCP has zero access to reviewer approval credentials.
  const planner = new QueuePlannerService(wb);

  const server = new McpServer({
    name: "buffer-queue-planner-mcp",
    version: "0.2.0"
  });

  server.tool(
    "list_queue_state",
    "Read the current Buffer launch-week queue revision, posts, channel daily caps, and tag rules.",
    {},
    async () => {
      const state = planner.getQueueState();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                queueRevision: state.queueRevision,
                postCount: state.posts.length,
                channelRules: state.channelRules,
                tagRules: state.tagRules,
                posts: state.posts.map((p) => ({
                  postId: p.postId,
                  channel: p.channel,
                  title: p.title,
                  tag: p.tag,
                  scheduledDate: p.scheduledDate,
                  scheduledTime: p.scheduledTime,
                  pinned: p.pinned,
                  postRevision: p.postRevision
                }))
              },
              null,
              2
            )
          }
        ]
      };
    }
  );

  server.tool(
    "preview_queue_replan",
    "Compute a non-destructive Queue Planner replan preview using the exact same SQLite rules engine as the UI and GraphQL API. Hands the preview URL to the human reviewer for authenticated approval and Apply in the workbench UI.",
    {
      blockedDates: z
        .array(z.string())
        .describe("ISO dates (YYYY-MM-DD) to block, e.g. ['2026-05-20']."),
      dailyCapOverrides: z
        .object({
          linkedin: z.number().int().min(1).max(10).optional(),
          instagram: z.number().int().min(1).max(10).optional(),
          threads: z.number().int().min(1).max(10).optional()
        })
        .optional()
        .describe("Optional temporary per-channel daily cap overrides.")
    },
    async ({ blockedDates, dailyCapOverrides }) => {
      const preview = planner.previewReplan({
        blockedDates,
        dailyCapOverrides: dailyCapOverrides as Partial<Record<ChannelId, number>> | undefined,
        source: "mcp"
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                previewId: preview.previewId,
                previewHash: preview.previewHash,
                baseQueueRevision: preview.baseQueueRevision,
                source: preview.source,
                status: preview.status,
                summary: preview.summary,
                moves: preview.moves,
                unresolved: preview.unresolved,
                preservedPins: preview.preservedPins,
                requiresReviewerApprovalInUi: true,
                reviewUrl: `${WORKBENCH_URL}/?previewId=${preview.previewId}`
              },
              null,
              2
            )
          }
        ]
      };
    }
  );

  return { server, wb, planner };
}

async function main() {
  const { server, wb } = createQueuePlannerMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.on("SIGINT", () => {
    wb.close();
    process.exit(0);
  });
}

const isDirectRun = process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js");
if (isDirectRun) {
  main().catch((err) => {
    console.error("MCP server failed:", err);
    process.exit(1);
  });
}
