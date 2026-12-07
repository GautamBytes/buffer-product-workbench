# Buffer Product Workbench

This is an independent TypeScript + React prototype I built around three practical workflows that show up when social teams — and MCP agents — coordinate a real multi-channel launch in Buffer (**Notes 2.0 Launch** across LinkedIn, Instagram, and Threads).

Everything runs locally on **Node.js 22+** with persistent SQLite (`node:sqlite`, WAL mode), a local GraphQL API (`/graphql`), and a real local stdio MCP server (`src/mcp/server.ts`) sharing the exact same scheduling engine. Fonts (**Inter** for UI controls and **Figtree** for headings) are bundled locally via `@fontsource` with their SIL OFL licenses in `docs/licenses/`, so all screens render cleanly with zero remote font requests. All channels, posts, approvals, and metrics are synthetic — nothing calls live Buffer or social APIs, and nothing ever posts or publishes.

## Try it in 30 seconds

```bash
npm install
npm run build

# Run in preview-only mode (no reviewer passcode configured)
npm start

# Or enable reviewer sign-in with an operator-provisioned local passcode
BUFFER_REVIEWER_PASSCODE="choose-a-local-passcode" npm start
```

Open `http://127.0.0.1:4173` to walk through all three tabs. Every page load starts in **preview-only mode** with no reviewer session cookie. To approve and apply a Queue Planner preview, click **Reviewer Sign-In** in the top bar and enter the passcode you set in `BUFFER_REVIEWER_PASSCODE`. You can click **Reset Demo** at any time to restore the initial launch week.

If you prefer verifying from the terminal:

```bash
# Typecheck client + server
npm run typecheck

# Run all 10 integration & regression tests (stale previews, occupied-slot undo, auth boundary, experiments, MCP)
npm test

# Run the standalone MCP client parity & auth-boundary check
npm run mcp:verify
```

## Why these three workflows

Buffer already ships solid scheduling, Insights takeaways, and companion client sign-off links. Once a small team — or an AI agent over MCP — starts editing a live launch week across channels, three sharper trust problems appear:

1. If a launch date shifts or a day gets blocked, can a planner (or an MCP agent) repair the week without quietly breaking pinned launches, overwriting a teammate's edit, or double-booking a slot on Undo?
2. If someone tweaks one LinkedIn link after client sign-off, can we reopen *only* that channel with an exact diff instead of resetting every channel or publishing an unreviewed version?
3. When a team checks whether morning or afternoon posts perform better, can the analytics refuse to call a premature winner from age-skewed lifetime totals — and hand a clean next trial straight back into the planner?

Each tab in this workbench works through one of those problems end to end around the same synthetic launch campaign.

### 1. Queue Planner with Preview, Stale-Check & Undo

Moving posts around a busy launch week is where automation either earns trust or breaks it. Here, the UI, GraphQL API, and stdio MCP tool all run the same deterministic planner: tag rules, per-channel daily caps, blocked days, and pinned Tuesday launch posts.

When you block `Wed May 20`, the planner computes a full before-and-after diff (`3 posts move, 3 stay pinned`) with a concise reason for every move — and if blocking multiple days makes a tag rule impossible to satisfy, it leaves those posts explicitly unresolved instead of silently bending a rule.

Every preview is bound to a SHA-256 `previewHash` and the `baseQueueRevision` it was computed from:

- **Cross-tab stale protection:** If a teammate edits a post in another tab before you click Apply, the server rejects the preview inside a `BEGIN IMMEDIATE` SQLite transaction with zero partial updates and tells you what changed.
- **Safe, conflict-aware Undo:** Undo validates every slot restoration against current slot occupancy, post-Apply edits, and the channel's persisted daily cap inside one transaction. If another Instagram post moved into a vacated slot, Undo preserves both posts, reports the conflict, and restores the other eligible posts.
- **Explicit MCP & reviewer boundary:** The local MCP server exposes only `list_queue_state` and `preview_queue_replan` — it has no Apply tool, no reviewer credentials, and no approval grants. Applying a preview requires signing in as a reviewer (`POST /api/reviewer/sign-in` -> `HttpOnly; SameSite=Strict` signed session + CSRF token) and minting a single-use HMAC-signed grant bound to `(previewId, previewHash, baseQueueRevision, reviewerSessionId)` that Apply consumes atomically.

![Queue Planner populated replan preview](docs/screenshots/1-queue-planner.png)

### 2. Campaign Review with Versioned Approvals + Channel Preflight

Approving a campaign shouldn't mean approving a moving target. This screen groups LinkedIn, Instagram, and Threads launch posts into one review package, hashing each channel's exact reviewed payload (`SHA-256`) on approval.

If a teammate edits the LinkedIn destination URL after sign-off, **only LinkedIn** moves to the focused re-approval card (`v1 -> v2`) showing the exact before/after link diff next to a rendered synthetic preview. Instagram and Threads stay cleanly summarized as `Approved v1` with their original hashes intact.

Stale approvals (`Try Stale Approve (v1)`) are rejected with `STALE_REVIEW_VERSION` (`409`), and deterministic channel preflight keeps hard blockers (such as missing Instagram media or over-limit Threads copy) visually distinct from advisory notes (such as LinkedIn rendering an uploaded image instead of an automatic link preview card).

![Campaign Review with LinkedIn awaiting re-approval](docs/screenshots/2-campaign-review.png)

### 3. Content Experiments (Same-Age Snapshots + Plan Next Trial)

Comparing raw lifetime engagement across posts published days apart is one of the easiest traps in social analytics. In the default **Incomplete Cohort**, older morning carousels (`300h` average age) look far ahead of afternoon carousels (`38h` average age) on raw lifetime totals (`148` vs. `73.7` engagements) — purely because morning posts have had over a week longer to accumulate clicks.

Instead of declaring a false winner, the experiments engine checks every post against one consistent fixture clock (`2026-05-19T21:00:00Z`), verifies `publishedAt` UTC time groups and format comparability, and requires `3` verified `48h ± 1h` snapshots per group. When two afternoon posts are still under 48 hours old, the screen leads with **Two afternoon posts still need 48-hour data**, demotes preliminary averages so they don't look like a verdict, includes an explicit non-causation guardrail, and offers **Plan Next Trial in Queue Planner** — handing `2 trial posts proposed, 3 stay pinned` straight into Tab 1 for human confirmation.

Switching to **Complete 48h Cohort** shows what an honest age-matched comparison looks like once all 6 posts (`3/3` Morning vs. `3/3` Afternoon) have verified `48h` snapshots, with every underlying post expandable one level down.

![Content Experiments missing-evidence guardrail](docs/screenshots/3-content-experiments.png)

## 5-minute walkthrough

If you want to click through the whole story locally at `http://127.0.0.1:4173`:

1. **Queue Planner (Tab 1):** Start signed out and click **Block Wed May 20** to see the split calendar and `3 posts move, 3 stay pinned` preview in preview-only mode. Click **Reviewer Sign-In** in the header and enter your local `BUFFER_REVIEWER_PASSCODE`. Open `http://127.0.0.1:4173` in a second tab, edit a Wednesday post (*3 Ways Small Teams Review Queues Faster*), then return to Tab 1 and click **Confirm & Apply Plan** — the server rejects the stale preview cleanly. Click **Refresh Plan**, confirm, and apply. Next, move another Instagram post into `Wed May 20 10:00` and click **Undo Last Apply** to see Undo restore LinkedIn and Threads while protecting the occupied Instagram slot. Try **Test Unresolvable Rules** to see impossible constraints leave posts explicitly unresolved.
2. **Campaign Review (Tab 2):** Click **Approve All Ready (3)** to lock all three channels at `v1`. Click **Simulate Link Edit** on LinkedIn — only LinkedIn returns for review (`v1 -> v2`) with the exact URL diff while Instagram and Threads stay `Approved v1`. Click **Try Stale Approve (v1)** to see the `409` stale-version guard, then click **Approve LinkedIn v2**.
3. **Content Experiments (Tab 3):** On **Incomplete Cohort**, click **Compare misleading lifetime totals** to see how raw totals skew toward older morning posts, then return to the `48h` matched view and expand **Underlying posts & 48-hour snapshots**. Switch to **Complete 48h Cohort** to inspect the age-matched `3/3` vs. `3/3` comparison (`+22.9%`), then click **Plan Next Trial in Queue Planner** to verify the `2 trial posts proposed, 3 stay pinned` preview arrives in Tab 1 awaiting explicit confirmation.

## How this maps to production

Everything runs locally with zero external API keys so you can test concurrency, auth boundaries, and MCP handoff safely offline:

| Piece | Here (local workbench) | Production swap |
| --- | --- | --- |
| **State & transactions** | Persistent SQLite (`node:sqlite`, WAL mode, `BEGIN IMMEDIATE`), queue revisions, and conflict-aware Undo | Workspace-scoped Postgres/MySQL with optimistic revision locking on queue mutations |
| **GraphQL + MCP** | Local `POST /graphql` + stdio `@modelcontextprotocol/sdk` server strictly limited to `list_queue_state` and `preview_queue_replan` | Buffer GraphQL API + Buffer MCP server handing off preview review links to the web composer |
| **Reviewer auth** | Preview-only by default; operator-provisioned `BUFFER_REVIEWER_PASSCODE` verified in constant time, `HttpOnly; SameSite=Strict` signed session + CSRF token, and single-use HMAC apply grants bound to preview ID, hash, revision, and session | Buffer OAuth/SSO user sessions + workspace RBAC approval permissions |
| **Approvals & preflight** | Real SHA-256 payload hashing, version-bound approval checks, field-level diffs, and deterministic channel preflight rules | Persisted campaign post revisions + Buffer client review links and channel validators |
| **Experiments** | Same-age `48h ± 1h` snapshot validation, `publishedAt` UTC group checks, single fixture clock (`2026-05-19T21:00:00Z`), and Queue Planner trial handoff | Scheduled `24h`/`48h` analytics snapshot ingestion inside Buffer Insights |

## Buffer references

- Planned tag-based scheduling: https://suggestions.buffer.com/p/tag-based-scheduling-for-efficient-queue-management
- Grouped cross-channel posts: https://suggestions.buffer.com/p/group-related-posts-for-different-channels
- Client review workflow: https://suggestions.buffer.com/p/send-a-schedule-of-content-for-client-review
- Buffer Insights launch: https://buffer.com/resources/meet-insights/
