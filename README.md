# Buffer Product Workbench

An independent local TypeScript + React prototype exploring three connected Buffer product workflows around one synthetic launch (**Notes 2.0 Launch** across LinkedIn, Instagram, and Threads):

1. **Queue Planner with Preview, Stale-Check & Undo**
2. **Campaign Review with Versioned Approvals + Channel Preflight**
3. **Content Experiments (Same-Age Snapshots + Plan Next Trial)**

Everything runs locally with persistent SQLite (`node:sqlite`, WAL mode), a local GraphQL API (`/graphql`), and a real local stdio MCP server (`src/mcp/server.ts`) sharing the exact same scheduling engine. Fonts (**Inter** for UI/controls and **Figtree** for headings) are bundled locally via `@fontsource` with their SIL OFL licenses in `docs/licenses/` so all screens render with zero remote font requests. There are zero live Buffer or social API calls, zero real posts, and zero external credentials required.

## Workbench walkthrough

### 1. Queue Planner — populated replan preview (`3 posts move, 3 stay pinned`)
![Queue Planner populated replan preview](docs/screenshots/1-queue-planner.png)

### 2. Campaign Review — only LinkedIn reopened (`v1 → v2`) while Instagram & Threads stay approved
![Campaign Review with LinkedIn awaiting re-approval](docs/screenshots/2-campaign-review.png)

### 3. Content Experiments — missing-evidence guardrail (`Two afternoon posts still need 48-hour data`)
![Content Experiments missing-evidence state](docs/screenshots/3-content-experiments.png)

## Quickstart

Requires **Node.js 22+** (uses built-in `node:sqlite`).

```bash
cd ~/Downloads/buffer-product-workbench
npm install
npm run build

# Start in preview-only mode (no reviewer credential configured)
npm start

# Or start with authenticated reviewer approval enabled (operator-provisioned passcode)
BUFFER_REVIEWER_PASSCODE="choose-a-local-passcode" npm start
```

Open `http://127.0.0.1:4173`. Every page load starts in **preview-only mode** with no reviewer session cookie. To approve and apply a Queue Planner preview, click **Reviewer Sign-In** in the header and enter the passcode you passed in `BUFFER_REVIEWER_PASSCODE`. If `BUFFER_REVIEWER_PASSCODE` is unset, the workbench runs cleanly in preview-only mode and denies approval/Apply grants.

- **Reset the synthetic demo at any time:** click **Reset Demo** in the top-right header (or `POST http://127.0.0.1:4173/api/reset`).
- **Run typecheck, full test suite, and standalone MCP client verification:**

```bash
npm run typecheck
npm test
npm run mcp:verify
```

## What actually runs vs. what is simulated

| Layer | Actually runs locally | Simulated by synthetic fixtures |
| --- | --- | --- |
| **State & concurrency** | Real SQLite database (`data/workbench.sqlite3`) with WAL mode, `BEGIN IMMEDIATE` transactions, revision tracking, and cross-tab stale detection | Seeded 9-post launch week (`May 18–22, 2026`), 3 channel rules, and 5 tag rules |
| **GraphQL + MCP** | Real local `graphql` endpoint (`POST /graphql`) + real stdio MCP server (`@modelcontextprotocol/sdk`) limited strictly to `list_queue_state` and `preview_queue_replan` | No live calls to `api.buffer.com`, `mcp.buffer.com`, LinkedIn, Instagram, or Threads |
| **Authenticated reviewer approval** | Ordinary page loads start in **preview-only mode** with no reviewer session. An operator provisions `BUFFER_REVIEWER_PASSCODE` outside the app (never in source control, fixtures, client bundles, logs, or MCP env). Signing in via `POST /api/reviewer/sign-in` verifies the passcode in constant time and issues an `HttpOnly; SameSite=Strict` signed session cookie + per-session CSRF token. `POST /api/reviewer/approve-preview` mints a single-use HMAC-signed grant bound to `(previewId, previewHash, baseQueueRevision, reviewerSessionId)` that `applyQueuePreview` verifies and consumes atomically in the Apply transaction. | Local operator passcode simulates Buffer's authenticated reviewer identity; in production this swaps directly to Buffer's OAuth/SSO user login + workspace RBAC |
| **Approvals & preflight** | Real SHA-256 payload hashing, version-bound approval checks, exact field-by-field diffs, and deterministic doc-sourced preflight rules | Synthetic launch captions, links, media names, and client reviewer sign-offs |
| **Experiments** | Real same-age snapshot validation (`capturedAt - publishedAt` within `48h ± 1h`), `publishedAt` UTC time-group verification, single consistent fixture clock (`2026-05-19T21:00:00Z`), format-comparability checks, and Queue Planner trial handoff | Timestamped synthetic `24h`/`48h` metric snapshots and lifetime totals |

## The three demo paths

### 1. Queue Planner with Preview, Stale-Check & Undo (Tab 1)
- Click **Block Wed May 20** to replan 3 displaced posts across LinkedIn, Instagram, and Threads while keeping all 3 pinned Tuesday launch posts fixed (`3 posts move, 3 stay pinned`).
- Open `http://127.0.0.1:4173` in a **second browser tab**, click **Edit** on a Wednesday post (e.g., *3 Ways Small Teams Review Queues Faster*), and save. Return to Tab 1, check the confirmation box, and click **Confirm & Apply Plan** — the server rejects the stale preview with zero partial writes and surfaces the teammate edit.
- Click **Refresh Plan**, confirm, and apply. Then optionally move another Instagram post into the vacated `Wed May 20 10:00` slot and click **Undo Last Apply** — Undo restores eligible posts cleanly while preserving both conflicting posts so the slot is never double-booked.
- Click **Impossible Rules (Unresolved)** (blocking Wed + Thu with LinkedIn cap `1/d`) to see `customer-story` posts left explicitly unresolved with the exact violated constraints instead of silently breaking rules.
- Run `npm run mcp:verify` to see a separate local MCP client confirm MCP exposes only `list_queue_state` and `preview_queue_replan` (no Apply or approval tools), matches GraphQL moves/pins identically, hands off the UI review URL, and that unauthenticated direct `/api/reviewer/approve-preview` (`401`) and `/graphql` `applyQueuePreview` (`UNAUTHORIZED_REVIEWER`) calls are rejected.

### 2. Campaign Review with Versioned Approvals + Channel Preflight (Tab 2)
- Click **Approve All Ready (3)** to approve LinkedIn, Instagram, and Threads bound to their exact `v1` payload hashes.
- Click **Simulate Link Edit** on LinkedIn (or edit any field via **Edit Copy / Link**). Only **LinkedIn** moves to the focused re-approval card (`v1 → v2`) with an exact before/after link diff alongside its rendered synthetic preview; Instagram and Threads collapse cleanly into `Approved v1` summaries.
- Click **Try Stale Approve (v1)** on LinkedIn to verify a reviewer acting from an outdated view is blocked (`STALE_REVIEW_VERSION`), then click **Approve LinkedIn v2** to approve the reviewed current revision.

### 3. Content Experiments (Tab 3)
- On **Incomplete Cohort**, the screen leads with **Two afternoon posts still need 48-hour data**, keeps preliminary averages visually secondary (`3 of 3` vs. `1 of 3` matched `48h` snapshots), and includes an explicit non-causation guardrail. Click **Compare misleading lifetime totals** to see how raw lifetime totals skew toward older morning posts (`300h` vs. `38h` avg age).
- Switch to **Complete 48h Cohort** to see a comparable 6-post cohort (`3/3` Morning vs. `3/3` Afternoon at exact `48h` age) produce an honest observed difference (`+22.9%`), with underlying post snapshots available one level down.
- Click **Plan Next Trial in Queue Planner** to hand a 2-post comparable trial preview straight into Tab 1 for human confirmation.

## Buffer references

- Planned tag-based scheduling: https://suggestions.buffer.com/p/tag-based-scheduling-for-efficient-queue-management
- Grouped cross-channel posts: https://suggestions.buffer.com/p/group-related-posts-for-different-channels
- Client review workflow: https://suggestions.buffer.com/p/send-a-schedule-of-content-for-client-review
- Buffer Insights launch: https://buffer.com/resources/meet-insights/
