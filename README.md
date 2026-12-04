# OrbitSentry

Private, single-owner dashboard UI for multi-account community monitoring, scam-review, AI reply drafting and analytics.
Next.js 15 (App Router) · React 19 · TypeScript · Tailwind CSS 3 · Radix primitives (shadcn-style) · Lucide · Recharts.

The supplied logo is served with a transparent background from `public/orbitsentry-logo.png`. It appears in the sign-in page, dashboard navigation, and browser icons.

> All product pages use authenticated backend data. Drafts, workspace preferences, and review decisions persist in MongoDB. Analytics and text-rule signals use readable, deduplicated messages from the rolling 24-hour window. AI generation uses OpenRouter only after an explicit Generate action; generated replies remain editable drafts.

## Screenshots

These screenshots show OrbitSentry in a test workspace.

**Overview** brings connected accounts, Discord server coverage, and recent scan activity into one dashboard.

![OrbitSentry overview with connected accounts, server totals, and recent scans](docs/screenshots/overview.jpg)

<details>
<summary>Auto Scan, Opportunities, and Analytics</summary>

### Auto Scan

Track scan progress across accounts and review previous runs.

![Auto Scan dashboard with per-account scan progress](docs/screenshots/auto-scan.jpg)

### Opportunities

Find paid work and revenue-sharing projects in Discord posts, with the original wording that matched.

![Opportunities feed with a sample contract, posted budget, and matching evidence](docs/screenshots/opportunities.jpg)

### Analytics

Review message activity and detected text patterns from the last 24 hours.

![Analytics dashboard showing 24-hour activity and text-pattern charts](docs/screenshots/analytics.jpg)

</details>

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run build && npm start
npm run typecheck
```

## Routes

`/login` · `/` Overview · `/accounts` · `/auto-scan` · `/servers` · `/channels` · `/scam-watch` · `/ai-assistant` · `/drafts` · `/analytics` · `/search` · `/settings`

`/login` is standalone; all others share the dashboard shell (`app/(dashboard)/layout.tsx`).

## Structure

| Path | Purpose |
|---|---|
| `app/` | Routes |
| `components/layout/` | Sidebar, header, shell, notifications, providers (theme + toasts) |
| `components/ui/` | Primitives: Button, Modal, ConfirmDialog, Switch, DropdownMenu, badges (Status/Risk), DataTable, MetricCard, PageHeader, EmptyState/ErrorState/LoadingSkeleton, AsyncBoundary |
| `components/<feature>/` | accounts, servers, channels, security, ai, drafts, analytics, settings |
| `lib/api/index.ts` | **Backend seam** — one function per resource |
| `lib/workspace-defaults.ts` | Initial interface preferences and draft folder names |
| `types/` | Shared interfaces (Account, Server, Channel, Message, ScanJob, SuspiciousAccount, EvidenceRecord, AIRecommendation, Draft, AnalyticsSummary, WorkspaceSettings) |

## Connecting the backend

### Local service configuration

MongoDB and OpenRouter are the selected backend services. Copy `.env.example` to
`.env.local` and supply `MONGODB_URI` and `OPENROUTER_API_KEY`. The database name
defaults in the example to `communeai` via `MONGODB_DB_NAME`.

`.env.local` is excluded by `.gitignore`. These variables are server-only: read
them from server-side code, and never prefix them with `NEXT_PUBLIC_` or return
them in API responses. OpenRouter is optional: browsing conversations, reports, reviews, and saved drafts works without an AI key.

All data flows through `lib/api/index.ts` and returns `{ data, demo: false }`. Requests use the authenticated Node/MongoDB API, with loading/error/empty states and retry controls.

Implemented adapters include authentication and owned session revocation, accounts, scans and notifications, server/channel/forum browsing, profiles, drafts/templates/trash, settings, analytics, security review, optional AI generation, and global search.

## Deliberate limits

- The interface is available in English. AI reply language is selectable separately; unavailable interface translations are not offered as working controls.
- Analytics and automatic evidence use the rolling 24-hour message window. There are no fabricated multi-week charts or comparison percentages. CSV uses the current account/server/range filters; Print / Save PDF opens the browser's print dialog.
- Scam Watch runs explicit text rules, not identity verification or domain reputation lookup. It does not automatically contact, block, report, or ban users. Review notes and decisions are private to the signed-in administrator and contain no automatic copies of expired evidence.
- AI generation is an explicit request to the configured OpenRouter model. The selected message and optional preceding context are sent only after clicking Generate reply. Provider credits, authorization failures, timeouts, rate limits, and empty replies surface as errors. No AI call is made simply by browsing the page. See the [OpenRouter completion API](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request).
- Drafts are manually saved, copied, restored from Trash, or explicitly deleted. Templates are user-created, not pre-populated examples. Optimistic revisions reject conflicting saves from another tab. Scheduling outbound Discord messages is not offered.

- No registration, sign-up or social login.
- Transient MongoDB startup failures retry with capped backoff. Atlas hostname lookup can fall back to process-local public DNS resolution when the OS lookup fails; hostnames, TLS verification, and authentication stay intact. Set `MONGODB_DNS_FALLBACK=false` to require the system resolver exclusively. No Windows DNS settings are changed.
- Add Account has one cookie/session-data field. Accepted inputs are cookie JSON arrays, Cookie/Authorization headers, Netscape exports, session JSON (`token`, `authorization`, or OAuth `access_token`), browser storage-state exports with Discord localStorage authorization, or a token. An authorization credential is required: ordinary Discord tracking cookies alone cannot authenticate its API.
- A successful import verifies `GET https://discord.com/api/v10/users/@me`, derives the account name and identifier, and upserts one account per Discord user ID. "Online" means its session was verified at the displayed timestamp, not live Discord presence. Server/channel discovery is not part of import.
- Account avatars come from Discord's verified profile and are stored with the account. Custom avatars (including animated avatars) and Discord's default avatars appear in account cards, details, and server account filters. Existing connected profiles refresh on account listing, at most once an hour; failed refreshes retain the saved avatar and retry after five minutes. Image load failures fall back to an initial. CDN URL rules follow [Discord's image formatting reference](https://docs.discord.com/developers/reference#image-formatting).
- Credentials use AES-256-GCM encryption in MongoDB and are excluded from API responses and logs. Configure `ACCOUNT_ENCRYPTION_KEY` with a stable base64-encoded 32-byte random key (see `.env.example`). Disconnect removes the account and its saved session, scan history, and indexed data from the workspace.
- Channel viewer is read-only; there is no send box and no auto-send anywhere. AI replies are copy/edit/save-draft only.
- Scam Watch shows risk as an automated signal with reasons — no "confirmed scammer" labels and no ban/report actions.
- Only theme/density/motion preferences are kept in `localStorage`.

## Backend & authentication (`backend/`)

Fastify + TypeScript. Single administrator, no registration. Passwords are hashed with Argon2id in MongoDB; sessions live in Redis (only a SHA-256 of the random token is stored) and travel in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` + `__Host-` prefix in production). "Remember this device" makes the cookie persistent for `REMEMBER_TTL_DAYS` (30); otherwise it is a browser-session cookie valid for `SESSION_TTL_HOURS` (12). Login is rate-limited per client IP (`LOGIN_RATE_LIMIT`/min, Redis-backed; set `TRUST_PROXY` to the reverse proxy's address only when that proxy sets `X-Forwarded-For`), input is validated with zod, state-changing requests from other origins are refused, and every `/api/*` route except `POST /api/auth/login` and `POST /api/auth/logout` requires a session. Dashboard pages are gated by `middleware.ts`, which validates the session against `/api/auth/me` and redirects to `/login` (fails closed if the backend is down). Next.js proxies `/api/*` to `BACKEND_URL`.

```bash
# Optional: set REDIS_URL in .env.local to use Redis (otherwise dev uses in-memory sessions)
cd backend && npm install
npm run setup:admin                       # interactive, one-time; add -- --reset to replace the admin
npm run dev                               # API on :4001 (loads ../.env.local)
cd .. && npm run dev                      # dashboard
cd backend && npm test                    # no Mongo/Redis needed (in-memory fakes)
```

Endpoints: `POST /api/auth/login` `{ id, password, remember? }`, `GET /api/auth/me`, `POST /api/auth/logout`, `GET /health`, `GET /api/accounts`, `POST /api/accounts/import` `{ cookieData }`, `POST /api/accounts/:id/disconnect`, and `POST /api/accounts/clear`. Disconnect returns `{data:{id,removed:true},demo:false}`; clear returns the number removed. All resource routes require an administrator session; imports and AI generation are rate limited. The frontend proxy and backend both default to port 4001; port 3000 serves the frontend.

## Account scans

The overview uses authenticated `GET /api/overview` data: connected accounts, distinct Discord servers and accessible/indexed channels, retained message totals, active jobs, recent servers/messages, and an hourly chart over the rolling 24-hour window. A searchable fleet list shows eight matching accounts instead of rendering an unbounded card grid. Accounts supports 25/50/100-row pages, selection across pages, bulk scan/pause/resume, and attention/queue/status filters. Progress is inline immediately before each account's scan control. Unsupported demo security/opportunity statistics are not shown on the overview.

Server and channel catalogs group by Discord IDs, so shared memberships produce one entry. Server entries include all linked `accountIds` for account filters. Membership records remain separate internally to preserve permissions and independent disconnect behavior. Channel/message views merge readable memberships and deduplicate message IDs; data from restricted memberships is excluded. Overview counts apply the same deduplication and retention rules.

### Paid work and profit projects

The Intelligence navigation links to `/opportunities`. Classification reads the actual post text, embed titles/descriptions, and embed fields. Results distinguish hiring, paid service offers, and revenue/profit ventures. A hiring title alone, a mention/link reply, or a generic SaaS reference is insufficient: payment or a commercial model must be stated in the original content. Volunteer/free work, closed roles, course-help questions and obvious guaranteed-return/credential pitches are excluded. Match details quote the payment/revenue wording so readers can review the evidence; these rules do not verify the author's legitimacy.

Discovery paginates all readable forum/media originals, including archived posts older than one day, across connected-account memberships. Shared forums are deduplicated; durable page offsets resume after restarts. Fair page slices have no overall one-page/result cap. Once caught up, discovery reads the recent activity frontier every five minutes, stops when it reaches unchanged saved activity, and resumes unfinished pages. Coverage, retries and Discord's 10,000-post search limit are reported explicitly. Retained channel messages from the last 24 hours are included separately.

`GET /api/opportunities` supports `kind=all|paid-project|revenue-project`, literal `q`, `serverId`, and snapshot cursor pagination. Shared-account message copies deduplicate by Discord message ID. `POST /api/opportunities/refresh` schedules a fresh activity check without discarding unfinished cursors. Live events update the feed while preserving the reader's place on older pages.

Reviewed originals are saved in a separate `OpportunityOriginal` cache for 24 hours from capture, including originals published earlier. Bodies deduplicate by Discord message ID across joined accounts. Discovery saves the body before publishing its result, and feed pages include cached content and evidence so selecting a loaded post needs no extra request. Previously opened results are also reused in the current browser view. A cache miss fetches the original once; an expired copy cannot be served while waiting for MongoDB's TTL sweep. `GET /api/opportunities/forum/:channelId/:messageId` validates current account/channel/forum access before serving a saved body. Disconnect removes that account's ownership and deletes copies with no remaining owners. Normal `IndexedMessage` channel history still expires 86,400 seconds after publication. Existing drafts remain under **Saved replies**.

Exact original/author proofs use the authorized message-list endpoint with `around` and `limit=1`; the returned message ID must match the target, so a deleted post's neighbour is never used as its evidence. This avoids the single-message endpoint's HTTP 403 response for saved user sessions. A change to classification rules invalidates old classifications and restarts their review rather than continuing to display old false positives.

Discovery uses four bounded workers with short page slices, saved activity/cursors, and oldest-served ordering across cycles. Unchanged cached originals are reused; unfinished pages continue fairly without waiting for every other forum to finish. Existing metadata results are warmed in the background. Channel scans default to 100 messages per request, batch 500 unchanged channels per storage update, and claim only known ready jobs rather than writing a claim for every empty worker slot. Discord rate-limit backoff and cursor/permission checks remain enabled.

From `backend/`, run `node_modules/.bin/tsx --env-file=../.env.local test/opportunities-check.ts` for the disposable recent-message/API regression; `--serve` starts its browser fixture on 4100. `test/opportunities-discovery-check.ts` verifies saved originals, zero-request cache hits, expiry, saved-page recovery, incremental reuse, account fallback, permission changes, pagination and disconnect cleanup. `test/scan-throughput-check.ts` checks 512 channels and confirms unchanged channels make no Discord reads. `test/opportunities-cache-live.ts` reports live preloaded-body counts and timings without logging contents or querying Discord. `test/opportunities-ui-fixture.ts` is a separate browser-only fixture on 4100 with local responses and no external connections; it must never be used for production results.

Message scans retain author IDs, avatar hashes, and discriminators. Channel messages and overview messages use Discord custom, animated, or default avatar URLs. Older cached messages missing identity fields get a bounded, on-view author refresh (at most two recent pages with a five-minute retry cooldown); only matching saved message identity fields are updated, with no new content or cursor reset. Failed image loads retain the initial-letter fallback.

Importing an account automatically queues its initial scan. The first phase maps every returned guild channel type, categories, and accessible active threads across its servers before reading any messages. The saved map includes type, parent, category, icons, and activity IDs. The server detail page exposes the mapped structure; the message viewer includes forums and media. Their searchable post browser pages through active and archived posts. Opening a post uses the read-only 24-hour message loader. Denied forum memberships also hide their cached child posts from Overview, direct history/profile endpoints, search, and reports.

Later jobs use saved server membership and refresh lightweight channel activity summaries. Only channels with messages beyond the saved cursor receive message requests. Server membership is refreshed hourly by default to find newly joined/left servers; this is metadata discovery, not a history backfill. Unchanged channels and temporarily denied resources are skipped. Permission denials receive a cooldown rather than continuous retries.

Unchanged channels are checked in memory and their durable markers are written in batches of 100. Each batch validates job/account state and saves progress, instead of making several sequential database round trips per skipped channel. Changed channels retain per-page checkpoints. Account and job validation queries run concurrently; Discord request pacing and rate-limit waits are retained.

`SCAN_ACCOUNT_CONCURRENCY` defaults to 8 (range 1–32). Due accounts are queued in MongoDB batches of up to 200. A worker yields after `SCAN_SLICE_REQUESTS` requests (default 10) or `SCAN_SLICE_SECONDS` seconds (default 15), checked before the next read. The same job returns to the queue with its saved page/discovery markers. Ordering by the last-served time gives waiting accounts a turn before a large backlog resumes. A newly queued job takes its message snapshot when it first runs, so queue waiting does not freeze its upper bound. In-flight requests and rate-limit waits can exceed the slice budget. The unique active-job index and atomic job leases prevent duplicate work per account. Every account's latest scan state is returned, even above 100 accounts. Disconnect and shutdown abort and drain their affected workers.

Every message page uses Discord's exclusive `after` cursor. Message upserts finish before the cursor advances, so interrupted or failed pages can be retried without losing messages. Pages append to the retained history instead of replacing it. Each job has a fixed upper snapshot bound; the rolling 24-hour lower cutoff is checked before a request, after its response, and before saving. Future messages never advance that job's cursor. A completely expired job asks for a fresh scan. Completed channel/page and discovery markers survive pause, process restart, and lease recovery; resuming the same job does not repeat completed discovery.

`SCAN_MESSAGE_LIMIT` is the page size (default 50, maximum 100). `SCAN_PAGES_PER_CHANNEL` bounds pages per channel in one job (default 5). Backlogs continue automatically in subsequent jobs from their last committed page, normally after five seconds, instead of restarting from the beginning. Completed histories can seed a shared Discord-channel cursor across saved accounts without copying private message content between accounts. Legacy stored message IDs are used to migrate old checkpoints.

Automatic scanning is enabled by default while the backend is running. `SCAN_INTERVAL_SECONDS` defaults to 60; `SCAN_DISCOVERY_INTERVAL_SECONDS` defaults to 3600. Due times, account preferences, jobs, maps, and message cursors are persisted in MongoDB. Pausing also pauses automatic scheduling and keeps the active job's saved position; Resume or a manual scan enables it again. The Auto Scan page has per-account switches, filtered/paginated jobs, and a bulk queue action. `SCAN_AUTO_ENABLED=false` disables background scheduling and import-triggered scans globally. Account/profile and icon refreshes run in the background without holding up list responses.

Authenticated `GET /api/live` pushes saved-page progress and notifications over one shared SSE connection per browser page. Alerts are persisted when message pages commit, before a complete scan finishes. New-message and failure alerts are coalesced per job, with 7-day metadata retention; they contain counts, not retained message content. `GET /api/notifications` pages through the inbox with a global unread count; `POST /api/notifications/read` stores per-viewer read receipts for the displayed revision. Newer revisions become unread again. A 30-second snapshot/reconciliation fallback recovers missed events and alerts after a connection or storage interruption. In-app alerts combine bursts; optional desktop alerts require the user's permission and an open signed-in page. This live feed reports indexed changes; Discord discovery and upstream rate limits still govern when source messages can be indexed.

`GET /api/scan-status` exposes running/queued/paused counts and oldest queue wait. `POST /api/accounts/actions` accepts up to 500 selected IDs and `scan`, `pause`, or `resume` in one request. Bulk queueing avoids individual-request rate limits. The frontend chunks larger selections. Dark mode uses neutral charcoal surfaces and muted accents, with open section layouts and subtle 4–8 px corners for controls/overlays.

Indexed messages have a MongoDB TTL index on `sentAt` with `expireAfterSeconds: 86400` (24 hours). Expiry uses the original Discord send time, not import time. Startup migrates an existing TTL index to 24 hours and immediately purges expired records; MongoDB's TTL monitor handles ongoing physical deletion independently of scans or API traffic. Reads of stored history hide expired records immediately. Physical deletion occurs on the background monitor's next pass and can lag under load; see [MongoDB TTL timing](https://www.mongodb.com/docs/manual/core/index-ttl/#timing-of-the-delete-operation). Mapping and cursor records are retained so message expiry never resets progress. Metadata refreshes do not delete unexpired cached messages.

The Channels reader opens conversations directly through Discord using `GET /api/channels/:id/messages?source=discord`. This includes older forum starters/replies and text-channel messages that the connected accounts can read. Older pages load on demand, and live catch-up preserves the reader's position. Direct pages never save message bodies to MongoDB, never enter the history result cache, and never move scan cursors. The UI labels this mode separately from the one-day indexed history used by overview, search, and reports. Old-message avatar profiles use an exact Discord message ID to verify the author and channel access; guessed authors, deleted proofs, and inaccessible parent forums cannot grant profile access.

All scan/data routes require an administrator session. Important endpoints:

- `POST /api/accounts/:id/scan`: manually queue/reuse a job (HTTP 202).
- `GET /api/scan-jobs`: persisted phase, map totals, requests, new messages, skipped unchanged channels, and backlog counts.
- `POST /api/scan-jobs/:id/pause`, `/resume`, `/cancel`: actual durable controls.
- `POST /api/accounts/:id/auto-scan` with `{ "enabled": true|false }`: persist automatic scheduling preferences.
- `GET /api/servers`, `/api/servers/:id/structure`, `/api/servers/:id/channels`: mapped structure. `GET /api/channels/:id/messages` reads retained messages; `?source=discord` reads an opened conversation directly without storing its bodies.

Discord permissions still apply. Authentication failures stop the job and require reconnection; rate limits use bounded retry waits. Discovery failures retain safe cached metadata and do not grant message access. See [Discord guild access](https://docs.discord.com/developers/resources/user#get-current-user-guilds) and [message permissions](https://docs.discord.com/developers/resources/message#get-channel-messages).

Server icons use Discord's guild metadata and support static/animated images. Missing icons are backfilled from guild metadata without reading channel histories. Account avatars and existing identities retain their saved data during the upgrade.

Disconnect waits for active work to drain, removes the identity and its indexed data, and prevents raced reads from restoring the row. Clear all accounts preserves administrator identities and drafts. For an explicit administrative reset, stop the API worker and run `cd backend && npm run clear:accounts -- --all`, then restart it. Browser regression fixtures remain isolated on port 4100; `BROWSER_TEST_PROGRESS=1` and `BROWSER_TEST_DISCONNECT_RACE=1` support the prior totals/removal checks. Browser-injected `data-sharkid` attributes are tolerated locally by shared form controls; `test/hydration-proxy.mjs` reproduces that case.

Run `node_modules/.bin/tsx --env-file=../.env.local test/incremental-persistence-check.ts` from `backend/` to test automatic initial mapping, cursor continuation, new-message appends, pause/restart, failed writes, persisted controls, and cleanup in a disposable database. `test/scan-persistence-check.ts` delegates to this current workflow check. Run `test/retention-persistence-check.ts` the same way to observe real TTL deletion without any scan (up to 125 seconds). For explicitly authorized live manual scans, `test/live-scan-check.ts` still uses the running worker.

`test/discord-history-check.ts` verifies 280 older forum messages, 350 recent channel messages, a 230-message burst, shared-account fallback, exact-author profile proofs, denied parent forums, unchanged scan cursors, and the one-day TTL in a disposable database. Add `--serve` only for the local browser fixture on port 4100. `test/forum-message-audit.ts` performs a read-only comparison of the reported live forum post with the direct-history endpoint and prints counts/dates only.

Run `test/scan-speed-check.ts` the same way for an isolated 881-channel performance regression: unchanged channels make no history requests, one changed channel downloads only after its saved cursor, cached messages survive, and a paused batch resumes from its saved marker. It reports elapsed time and database command counts and rejects a return to per-channel database checks.

`test/scan-concurrency-check.ts` verifies independent account progress and safe disconnect while another account's request is blocked, using two synthetic accounts in a disposable database.

`test/fleet-scale-check.ts` runs 120 synthetic accounts against real MongoDB and authenticated HTTP/SSE. It checks early page notifications, independent progress while one account is blocked, fair yields, exact cursor continuation, full fleet status beyond 100 jobs, paginated alerts, revision-aware per-viewer read receipts, restart, and bulk controls. This is a controlled regression, not a real Discord throughput guarantee. `BROWSER_TEST_FLEET=1` starts 125 static synthetic accounts in the browser fixture; its protected `/__test/fleet-update` endpoint demonstrates off-screen account updates without touching user data.

Account tests: `cd backend && npm test` covers parsing, Discord responses, encrypted storage, protected routes, and failure handling with controlled identities. To also check real MongoDB persistence, run `node_modules/.bin/tsx --env-file=../.env.local test/account-persistence-check.ts`; it creates and removes an isolated test database. `test/account-browser-server.ts` is an explicit localhost-only fixture for browser QA on port 4100; it never runs as part of the application.

## Persisted workspace features

Authenticated resource endpoints include:

- `GET/POST /api/settings` with optimistic revisions. Saved scan interval/concurrency/indexing preferences apply to the scheduler; notification preferences control alerts.
- `GET/POST /api/drafts` and `POST /api/drafts/:id` for save, trash, restore, manual-use timestamps, and deletion from Trash. Drafts are private to their owner and conflicting revisions are rejected.
- `GET /api/analytics` with `hours` (1–24), `accountId`, and `serverId`; current filtered results export to CSV or the browser print dialog.
- `GET /api/signals` and `POST /api/signals/:key/review`; automatic evidence is derived from current readable retained messages, while analyst decisions and notes persist separately.
- `GET /api/recommendations`, `GET /api/ai/status`, and explicit `POST /api/recommendations/:id/reply`; original message access and retention are rechecked before generation.
- `GET /api/search?q=...` searches readable servers/channels and retained authors/messages.
- `GET /api/auth/sessions` and `POST /api/auth/sessions/:id/revoke` list/revoke only the signed-in administrator's sessions. Session identifiers are hashes, not reusable authentication tokens.

Reports aggregate compact metadata in MongoDB and fetch only evidence/reply candidate bodies. Repeated-message grouping uses MongoDB's [$toHashedIndexKey](https://www.mongodb.com/docs/v8.2/reference/operator/aggregation/toHashedIndexKey/) and verifies representative text before presenting a review signal. Shared memberships and Discord message IDs are deduplicated. Covered metadata indexes avoid downloading every mapped channel or scanning message bodies merely to discover retained channels.

From `backend/`, run `node_modules/.bin/tsx --env-file=../.env.local test/workspace-persistence-check.ts` for the disposable database regression, including 2,000 extra mapped channels, persistence/restart/conflict tests, scope/retention checks, review actions, and a controlled AI transport. Add `--serve` only for the explicit browser fixture on port 4100. `test/workspace-live-audit.ts` prints real aggregate counts/timings without message content; `--warm` performs a second read using the same connection pool. `src/scripts/ensure-workspace-indexes.ts` idempotently applies only the report metadata indexes. Never run a real friend/DM mutation as part of these checks.
