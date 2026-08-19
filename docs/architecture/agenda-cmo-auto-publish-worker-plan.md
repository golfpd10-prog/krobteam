# Agenda CMO Auto-publish Worker — Implementation Plan

Status: **PLANNING ONLY**. No code changed, no migration applied, no cron created, no Facebook/Instagram API called for this document. Written 2026-08-21 after a live survey of the actual running system (schema inspected directly via `psql`, code read directly from `src/`, cron behavior confirmed via real log files) — every claim below is sourced from something verified this session, not assumed. Where the real system doesn't answer a question, that's stated explicitly rather than guessed. Updated 2026-08-22 with all 11 Product Decisions now confirmed by the Owner (see below) — **still planning only**, no code/migration/cron in this update either.

## Owner approval status

**Approved in principle (2026-08-21)**: the overall architecture, and specifically **cron every 1 minute → internal endpoint → Postgres polling with `FOR UPDATE SKIP LOCKED`** (§4) as the worker approach.

**All 11 Product Decisions confirmed (2026-08-22)** — see the full table in §13. Summary:

1. Auto-retry: max 3/channel, with backoff, **never** auto-retry an ambiguous provider outcome (ties directly to decision 8).
2. Manual retry that resolves every channel to success **does** recompute the schedule's aggregate status, flipping `partially_failed` → `published` (reverses this document's original recommendation — the Owner's call, now the design).
3. Deleting an asset or disconnecting an account with pending schedules must **warn first**, list the affected schedules, and require explicit confirmation — the current silent `ON DELETE CASCADE` is no longer acceptable as final behavior.
4. A plan lapsing before the scheduled time → `blocked`, with a reason and a CTA to the billing/packages page. Never auto-posts.
5. Starter tenants see summary status badges (Scheduled/Publishing/Published/Failed/Blocked) even without Growth+; advanced detail (calendar, per-channel expand, retry history, etc.) stays plan-gated as today.
6. Every pre-existing **overdue** row at launch → `blocked`, never auto-published retroactively (reconfirms 2026-08-21's directive 2).
7. A job overdue by **more than 15 minutes** → `blocked`, with three explicit Owner actions: "โพสต์ตอนนี้" (post now), "เลือกเวลาใหม่" (pick a new time), "ยกเลิก" (cancel).
8. Provider-reconciliation policy substantially refined — see the dedicated write-up below and in §6/§12: a **new channel-level status** (`needs_review`) is required, auto-retry is only ever allowed once an outcome is *confirmed* (not merely assumed) not-posted, and **Production auto-publish may not be turned on while any ambiguous outcome is still being auto-retried** — a hard go/no-go gate on round 7.
9. Stranded `claimed`/`publishing` alert threshold: 10 minutes (confirms this document's original recommendation).
10. Poll interval: 1 minute (confirms the already-approved architecture).
11. **Every** pre-existing `studio_scheduled_posts` row — overdue or not — must go to `blocked` and require a fresh, explicit Owner re-confirmation before the worker will ever touch it (the strictest reading of decision 6/directive 1's consent principle, resolving the open question this document raised on 2026-08-21). The re-confirmation screen has five mandatory content requirements — see §10.

**Additional confirmed requirements** (2026-08-22, beyond the numbered 11):
- Kill switch defaults to **off** (confirms this document's original proposal).
- Crontab activation remains the strict final round (confirms directive 3).
- **A dry-run mode is required** before real posting is ever enabled — new requirement, design added to §9/§12/§14.
- **Audit log must explicitly cover**: claim, publish attempt, retry, blocked, cancel, and manual action — `scheduled_post_events`'s event-type list (§12) updated to enumerate these explicitly.
- The Worker's own commits must never bundle the still-uncommitted TikTok Shop/Commerce/Company-page work sitting in this working tree — reconfirmed, see the uncommitted-file report delivered alongside this update.
- Before any future code round starts, the uncommitted-file check must be run and reported again (standing process requirement, not a one-time check).

---

## 1. Current-state architecture (survey findings)

### `studio_scheduled_posts`
```
id, tenant_id, social_account_id (NOT NULL FK -> social_accounts, ON DELETE CASCADE),
studio_asset_id (NOT NULL FK -> studio_assets, ON DELETE CASCADE),
studio_product_id (nullable FK -> studio_products, ON DELETE SET NULL),
caption, scheduled_at (TIMESTAMPTZ NOT NULL), created_at,
review_status ('pending'|'approved'), idempotency_key, payload_hash
UNIQUE(tenant_id, social_account_id, idempotency_key)
```
No FK to `post_groups` or `publishing_jobs` at all. No `status` column tracking publish outcome — `review_status` means "an internal reviewer approved this bookmark," not "this was posted." One row per channel (a 3-channel schedule submission = 3 rows, no parent grouping row).

### `post_groups`
```
id, tenant_id, caption, media_url (NOT NULL), media_type, created_by, created_at,
studio_asset_id (nullable FK, ON DELETE SET NULL),
idempotency_key, payload_hash
UNIQUE(tenant_id, idempotency_key)
```
No status column — aggregate status is computed live from `publishing_jobs` at read time (Option A, decided and shipped this session in `GET /api/app/marketing/calendar`).

### `publishing_jobs`
```
id, tenant_id, social_account_id, caption, media_url, media_type,
status ('pending'|'retrying'|'posted'|'failed'), facebook_post_id, error_message,
posted_at, created_by, created_at, post_group_id (nullable FK -> post_groups, ON DELETE CASCADE)
```
`retrying` is a transitional claim state added this session for the single-job retry endpoint's atomic-claim guard — not a general async/queue status.

### `studio_assets`
```
id, tenant_id, type ('image'|'video'), file_url (NOT NULL), source ('chat'|'upload'),
prompt_used, character_ref_id, product_ref_id, created_by_session_id, created_at
```
No soft-delete column — deletion is a real `DELETE`. Because `studio_scheduled_posts.studio_asset_id` is `ON DELETE CASCADE`, **deleting an asset that has a pending schedule silently deletes the schedule too**, today, with no warning anywhere in the UI. Confirmed by reading the FK definition directly; not exercised live (no test asset was deleted to prove it — the FK behavior itself is the proof).

### `social_accounts`
```
id, tenant_id, platform ('facebook'|'instagram'), page_id, page_name,
access_token_ciphertext, access_token_iv, connected_by, connected_at, updated_at,
expires_at, last_validated_at, status ('active'|'expiring_soon'|'inactive')
UNIQUE(tenant_id, platform, page_id)
```
Disconnecting an account is a real `DELETE FROM social_accounts` (`src/app/api/app/publishing/accounts/[id]/route.ts:87`), not a status flip. Because `studio_scheduled_posts.social_account_id` is `ON DELETE CASCADE`, **disconnecting an account silently deletes every pending schedule for it too** — same class of silent-loss as the asset case above, and also currently un-warned.

### `tenants`
Has a real `timezone TEXT NOT NULL DEFAULT 'Asia/Bangkok'` column and a `plan` column (`starter`|`growth`|`business`). This is the actual source of truth for tenant timezone — confirmed by direct schema inspection, not assumed.

### Post-now endpoint (`src/app/api/app/publishing/post/route.ts`)
Fully atomic database-preparation phase (this session's corrective-audit work): one explicit transaction on one checked-out client creates `post_groups` + every `publishing_jobs` row, commits, and only *then* does the fan-out call the real provider via `Promise.allSettled`. Idempotency via `UNIQUE(tenant_id, idempotency_key)` + a server-computed `payload_hash`; a matching resubmission replays without re-posting; a mismatched one gets 409. This is the pattern the worker should reuse, not reinvent.

### `publishToChannel` (`src/lib/publishing-job.ts`)
Shared by the post-now fan-out and the retry endpoint. **Facebook** is a single call (`postPhotoToPage`/`postVideoToPage`). **Instagram is a 3-step async flow**: create media container → poll `waitForContainerReady` until `FINISHED` → `publishMediaContainer`. This means an Instagram job has three distinct places it can be interrupted mid-flight, not one — material to the crash-window analysis in §5.

### Retry endpoint (`src/app/api/app/publishing/jobs/[id]/retry/route.ts`)
Atomic claim: `UPDATE publishing_jobs SET status='retrying' WHERE id=$1 AND status='failed' RETURNING ...`. Only ever touches one job. Disclosed, still-open gap: a process crash between the claim and either terminal `UPDATE` (`posted`/`failed`) strands the job at `retrying` forever, with no sweeper anywhere in the codebase (`grep -rl publishing_jobs src/app/api/system/ scripts/` returns nothing).

### Marketing Calendar API (`GET /api/app/marketing/calendar`)
Computes aggregate `post_groups` status live via a `WITH group_status AS (...)` CTE over `publishing_jobs`, one batched query. Growth+-gated (`plan-access.ts`).

### `AgendaCmoView.tsx`
Two independent views: **list** (scheduled bookmarks only, reads `studio_scheduled_posts` via `listScheduledPosts()`, server-rendered, **not** gated) and **calendar** (merges the list view's bookmarks with the Marketing Calendar API's logged/published history, Growth+-gated — a Starter tenant sees `GrowthUpsellNote` instead of the calendar ever being fetched). The two are linked only by a **fuzzy match** (`findMatchingLoggedPost`): same `social_account_id`, exact trimmed caption match, within a 3-day window — there is no real foreign key connecting a schedule to what it produced, because nothing has ever produced anything from a schedule automatically.

### Cron/worker pattern already established in this repo
Every existing background job (`check-token-expiry`, `refresh-instagram-token`, `retry-failed-workflows`, `sync-lazada-orders`, `refresh-tiktok-shop-token`) follows the identical shape:
1. Host `crontab` entry (not inside the app container)
2. Calls a thin shell script under `scripts/*-cron.sh` that reads `CRON_SECRET` from `.env` and `curl -X POST -H "X-Cron-Secret: $CRON_SECRET" https://krobteam.com/api/system/.../route`
3. The route checks `isAuthorizedCronRequest()` (`src/lib/publishing-cron-auth.ts` — timing-safe shared-secret compare)
4. The route's path **must** also be added to `isPublicPath()` in `src/proxy.ts`, or the session-auth gate 401s it before the cron-secret check ever runs

This exact omission has now caused three separate silent-failure incidents (`retry-failed-workflows` and `sync-lazada-orders` on 2026-08-12, and `refresh-instagram-token` — found and fixed today, 2026-08-21, confirmed via `/var/log/instagram-token-refresh-cron.log` that every run since 2026-08-17 had 401'd). Whatever registers the auto-publish worker's own internal endpoint must not repeat this.

`retryFailedMarketingWorkflows()` (`src/lib/marketing-workflow-retry.ts`) is close prior art for the worker's own retry-sweep shape: a `retry_count` column, a hard cap (`AUTO_RETRY_MAX_ATTEMPTS = 3`), a per-sweep row limit (`MAX_PER_SWEEP = 20`), sequential (not concurrent) processing, and an explicit note that the cap exists specifically to stop a permanently-broken row from burning resources forever.

### Docker/deployment topology
`docker-compose.yml` defines exactly **one** service, `goblin-web-admin` — a single Next.js container, no replicas, no orchestrator (no k8s/Swarm manifests found anywhere in the repo). Confirmed single-instance today. No queue library (`bull`/`bullmq`/`agenda`/`redis`/`ioredis`) appears anywhere in `package.json`.

### Token refresh mechanisms
- **Instagram**: `src/lib/instagram.ts`, refreshes within `REFRESH_WINDOW_DAYS = 30` of the 60-day long-lived-token expiry, daily cron (now actually running, see above).
- **Facebook**: no active refresh mechanism found — `check-token-expiry` only *observes* `expires_at` and flips `social_accounts.status` (`active` → `expiring_soon` → `inactive`); nothing calls a Facebook refresh endpoint. (Long-lived Page tokens derived from a long-lived User token don't expire the same way Instagram's do, which is presumably why — but this plan does not assume that without it being confirmed by whoever owns the Facebook integration; flagging it as unconfirmed rather than asserting it.)
- **TikTok Shop**: separate ~7-day refresh cron built earlier this session — not relevant to this worker (Studio → Post only targets Facebook/Instagram).

### Tenant isolation
Owner-facing routes use `resolveAuthorizedTenantId`/`assertTenantAccessible` (`src/lib/owner-scope.ts`), which derives tenant from the session cookie. **A cron-triggered worker has no session** — every query it runs must carry an explicit `tenant_id` predicate itself; there is no middleware safety net for cross-tenant routes the way there is for session-based ones.

### Plan/department gating
`src/lib/plan-access.ts`: Marketing department (which gates Agenda CMO's calendar/logged view) requires Growth+. **Studio itself — including creating a schedule — is never gated** (`gatedDepartmentForPath` returns `null` for KrobStudio paths), so a Starter tenant can create a `studio_scheduled_posts` row today even though they can't see the Marketing Calendar view of what happened to it.

### Notification system
**None exists.** Searched for any generic notification table/library/route — nothing. `src/lib/system-alerts.ts` (`sendSystemAlertEmail`/`sendSystemAlertLine`) is a **fixed-recipient ops-alert channel** (`ALERT_EMAIL_TO`/`ALERT_LINE_USER_ID` env vars, one hardcoded destination) built for engineering to hear about cron failures — not a per-tenant-Owner product notification system. No proactive/push capability found in Secretary Mali's chat code either (purely reactive, session-based chat).

### Audit/event tables
**None exists for this domain.** `error_logs` in the shared Postgres instance is n8n's own workflow-error table (`workflow_name`/`execution_id`/`node_name` columns — clearly n8n-owned, cross-purpose to reuse). `/app/activity` (`getOwnerActivity`) is Task/Marketing-Workflow activity, unrelated to publishing. Any audit trail for the worker needs to be designed fresh.

### Timezone / UTC storage
`scheduled_at` is `TIMESTAMPTZ` — Postgres always normalizes and stores this as UTC internally regardless of what offset was submitted; the client already sends `new Date(scheduledAt).toISOString()` (confirmed in `StudioPostTab.tsx`), so **storage is already correctly UTC today**. Display is inconsistent: the Schedule confirm dialog uses the *browser's* `Intl.DateTimeFormat().resolvedOptions().timeZone` (this session's work), while `AgendaCmoView.tsx` hardcodes `timeZone: "Asia/Bangkok"` in several `toLocaleDateString`/`Intl.DateTimeFormat` calls rather than reading the real `tenants.timezone` column that exists. This is a real, confirmed gap between the schema (which has the right column) and the UI (which doesn't read it).

### Deployment topology
Single instance, confirmed above.

---

## 2. Gaps found — what a "scheduled post" actually means today

Data flow as it exists right now:

1. Owner picks an asset, channels, caption, date/time in Studio → Post → Schedule; the ConfirmDialog shows a warning that literally says *"ระบบยังไม่โพสต์ให้อัตโนมัติ คุณต้องกลับมากดโพสต์เองอีกครั้งเมื่อถึงเวลา"* (confirmed live in `StudioPostTab.tsx` — the disclosure is already accurate, this is direct evidence, not an inference).
2. If the asset was a fresh upload (not yet in the library), it's first promoted to a real `studio_assets` row via `POST /api/app/studio/assets`.
3. `POST /api/app/studio/scheduled-posts` inserts one row per selected channel into `studio_scheduled_posts`, idempotency-protected (this session's work).
4. The asset now shows a "ตั้งเวลาแล้ว" badge in the Library tab (`EXISTS (SELECT 1 FROM studio_scheduled_posts WHERE studio_asset_id = sa.id)`).
5. It appears in Agenda CMO's list view (ungated) and, if Growth+, the calendar view too, fuzzy-matched against any actual `publishing_jobs` history.
6. **When `scheduled_at` passes: nothing happens.** No process reads this table on a timer. The row just sits there, permanently in `review_status='approved'`, until an Owner manually opens Studio → Post again and clicks "Post" for real (creating an entirely separate, unlinked `post_groups`/`publishing_jobs` set) — or the row is orphaned by an asset delete/account disconnect cascade, or it's manually deleted from Agenda CMO's own delete button.

**Is a scheduled row "confirmed for publish" today?** The Confirmation dialog (item #6 of an earlier round) confirms the *bookmark creation*, not a publish intent the system will act on later — its own body text says exactly that (quoted above). So "confirmed" only in the sense of "the Owner deliberately created this reminder," not in any sense that authorizes an automated system to post on their behalf later. This matters directly for a product decision in §13: today's Schedule confirmation was never designed or worded as "I authorize this to auto-publish later" — building a worker that acts on existing rows without a fresh confirmation step would silently change what a past click meant.

---

## 3. Status lifecycle proposal

Following the same principle already decided for `post_groups` (Option A, live-computed aggregate, no stored parent status) — **do not add a redundant status column that can drift from `publishing_jobs`**.

### Stored in the database (on `studio_scheduled_posts`, a new column)
A **schedule-level** lifecycle, distinct from the per-channel `publishing_jobs.status`, because a schedule can legitimately be in a state (`claimed`, `blocked`) that has no single-channel equivalent:

| Status | Meaning | Set by |
|---|---|---|
| `scheduled` | Bookmark created, `scheduled_at` in the future or just reached, not yet picked up | Schedule creation (default) |
| `claimed` | A worker has atomically claimed this row and is about to prepare the post group/jobs | Worker, atomic UPDATE (see §5) |
| `publishing` | post_group + jobs created, provider calls in flight | Worker |
| `published` | every job succeeded | Worker, after fan-out |
| `partially_failed` | mixed success/failure across channels | Worker, after fan-out |
| `failed` | every job failed | Worker, after fan-out |
| `cancelled` | Owner cancelled before it was claimed | Cancel endpoint |
| `blocked` | worker found a hard blocker (token dead, account gone, plan lapsed — decision 4) OR the row is more than 15 minutes overdue (decision 7) OR it's a pre-existing row from before auto-publish launch needing re-confirmation (decisions 6 & 11) — reused deliberately across all three cases rather than adding three near-identical statuses; distinguished only by `error_message`/reason text and, for the 15-minutes-overdue case, by which of the three Owner actions (§10) are offered | Worker, pre-flight check / launch-time sweep |

That's 8 stored values — matching every value explicitly requested (`scheduled`, `claimed`, `publishing`, `published`, `partially_failed`, `failed`, `cancelled`), plus `blocked` (explicitly listed as "consider adding"). `blocked` now deliberately serves three related-but-distinct real-world cases (decisions 4, 6/11, 7) rather than growing three new statuses for them — each is disambiguated by `error_message` text and by which Owner actions the UI offers for it, not by a separate status value.

### New, decision-driven addition: `publishing_jobs.status = 'needs_review'` (decision 8)
Per the refined reconciliation policy, a per-channel outcome that the worker genuinely cannot determine (timeout, dropped connection, any response that doesn't clearly confirm success or failure) must land in a **new channel-level status**, `needs_review`, **not** silently stay `pending` and **not** be marked `failed` (which would make it auto-retry-eligible and risk a real duplicate post). This widens `publishing_jobs.status`'s CHECK constraint (§12) — the one place this document originally said no widening was needed; decision 8 changes that. Full retry-eligibility rules for `needs_review` are in §6.

### Computed, never stored
- **`overdue`** (the *early*, <15-minute kind): not a stored status — it's `status = 'scheduled' AND scheduled_at < NOW()`, a *view* over the `scheduled` state, computed at read time both in the worker's own claim query and in the UI. Once a row crosses 15 minutes overdue, decision 7 makes it a **stored** `blocked` transition (not merely a computed view anymore) — that boundary is deliberate: under 15 minutes, a normal worker pass will simply catch up and no one needs telling; past 15 minutes, per decision 7, the Owner must make an explicit choice, which requires the row to actually stop being silently `scheduled` and become a real, queryable `blocked` state.
- **`retrying`**: already exists as a `publishing_jobs.status` value (per-channel). Nothing new needed at the schedule level — a schedule with a mix of `posted` and `retrying` jobs is naturally `partially_failed`-leaning until the retry resolves, using the same precedence the Marketing Calendar CTE already implements for `post_groups`.
- **Per-channel status**: always `publishing_jobs.status` directly, never duplicated onto the schedule row. The schedule's own `published`/`partially_failed`/`failed` are set **once, at the end of one worker run**, then **recomputed exactly once more** whenever a manual retry resolves (decision 2, CONFIRMED — reverses this document's original recommendation): if a manual retry brings every channel to `posted`, the schedule's own status is explicitly recomputed and flipped from `partially_failed` to `published` at that moment. This remains a deliberate, disclosed departure from `post_groups`' "always compute live" (Option A) principle — the schedule's status is event-driven (recomputed on specific triggers: end of worker run, end of a manual retry), not continuously live, because nothing else should be able to silently change it between those two triggers.

---

## 4. Worker design — approaches compared

| Approach | Fit for this system | Trade-off |
|---|---|---|
| **Cron → internal endpoint** (existing pattern) | Excellent — zero new infrastructure, reuses `CRON_SECRET`/`isAuthorizedCronRequest`/`isPublicPath` exactly as every other background job does | Runs only as often as cron fires (minimum practical granularity ~1 min via cron, though this system's other jobs run 15min–daily); each invocation is a bounded HTTP request, so a very large backlog needs an explicit per-run cap (same as `retryFailedMarketingWorkflows`'s `MAX_PER_SWEEP`) |
| Dedicated Node worker (long-running process, its own `node worker.js`) | Possible, but this is a single-container deployment with no process manager (no PM2/supervisor found) — would need new container lifecycle management this repo doesn't have today | More infra to build and operate than the gap justifies right now |
| Worker thread inside the existing Next.js container | Doesn't fit `next start`'s process model well; Next.js API routes are request-scoped, not long-running-process-friendly | Fighting the framework |
| Separate worker container | Same reasoning as above, plus doubles deployment/monitoring surface for a single-tenant-base product at this stage | Real long-term option if volume grows, not justified today |
| Postgres-backed polling queue | This IS what's being proposed — `studio_scheduled_posts` itself, with `FOR UPDATE SKIP LOCKED` claiming, is already exactly this pattern, no new table needed for the queue itself | Polling interval is the real latency floor, not a downside given the product doesn't promise second-level precision |
| External queue service (SQS/Redis/etc.) | No such service exists in this stack today | Would be new infrastructure with no existing operational precedent — same objection as the dedicated worker |

### Recommendation
**Cron → internal endpoint, polling `studio_scheduled_posts` with `SELECT ... FOR UPDATE SKIP LOCKED`, run every 1 minute.**

Reasoning: this is the only option that adds *zero* new infrastructure classes to a repo that has never run a background process outside this exact pattern, it directly reuses the auth mechanism that's already been hardened by three prior incidents, and `FOR UPDATE SKIP LOCKED` gives genuine multi-worker safety (the explicit requirement "รองรับ worker หลายตัว") even though today's deployment is single-instance — if this cron ever fires twice concurrently (a slow run overlapping the next tick, or a future move to N instances), the claim query is correct either way, at no extra design cost. A 1-minute interval is far tighter than any existing cron in this repo (`sync-lazada-orders` runs every 15 minutes) but matches what "auto-publish at the scheduled time" actually needs to feel reliable to an Owner watching the clock.

---

## 5. Execution flow (with transaction boundaries)

```
0. Kill-switch / mode check (decision 8 gate + Owner requirement, new step):
   read system_settings.auto_publish_mode ('disabled' | 'dry_run' | 'live', §12).
   'disabled' -> worker exits immediately, claims nothing, this poll tick is a no-op.
   'dry_run' -> proceeds through steps 1-4 exactly as normal (real claim, real
     post_groups/publishing_jobs rows, real audit log), but step 5's provider
     call is replaced with a simulated outcome (never reaches Meta) -- see §12.
   'live' -> normal, real provider calls in step 5.
   This check is also where the round-7 go/no-go gate lives operationally:
   'live' must never be reachable in Production config while decision 8's
   ambiguous-outcome auto-retry gate is unresolved (enforced by the Owner's
   own review before flipping the setting, not by the worker itself refusing
   to run -- the worker trusts the flag, the discipline is in who's allowed
   to set it).

1. Worker polls: SELECT id FROM studio_scheduled_posts
   WHERE status = 'scheduled' AND scheduled_at <= NOW()
   ORDER BY scheduled_at ASC LIMIT <batch size>
   FOR UPDATE SKIP LOCKED
   [Transaction A starts here]

   -- Decision 7 branch, same query pass: any row already claimed/scheduled
   -- with scheduled_at < NOW() - 15 minutes is NOT processed here -- it's
   -- routed to the separate 15-minutes-overdue handling below instead of
   -- ever reaching step 2's claim.

1b. 15-minutes-overdue handling (decision 7, separate from the main claim path):
    UPDATE studio_scheduled_posts SET status = 'blocked',
      error_message = 'overdue_needs_owner_action'
    WHERE status = 'scheduled' AND scheduled_at < NOW() - INTERVAL '15 minutes'
    -- Never auto-published. Owner sees three actions in Agenda CMO (§10):
    -- post now (re-enters the claim path immediately, bypassing the
    -- overdue check since it's now an explicit fresh action), pick a new
    -- time (resets scheduled_at and status back to 'scheduled'), or cancel.

2. Claim: UPDATE studio_scheduled_posts SET status = 'claimed', claimed_at = NOW()
   WHERE id = $1 AND status = 'scheduled'   -- re-check, not just trust step 1
   [Transaction A commits here -- claim is now durable]

3. Pre-flight checks (own read, no lock held): tenant still active, plan still
   covers the current requirement (decision 4: a lapsed plan blocks here,
   with a reason + billing-page CTA, never auto-posts), social_account still
   exists and status='active' (not 'inactive'), studio_asset still exists
   (file_url resolvable), access token decryptable and not expired.
   -> any failure: UPDATE status = 'blocked', error_message = <reason>. STOP. No transaction held.

4. Create-or-reuse post group + jobs -- reuses preparePostGroupAndJobs's EXACT
   pattern from publishing/post/route.ts: one transaction, one checked-out
   client.
   [Transaction B: BEGIN]
     - idempotency key for THIS attempt = deterministic, derived from the
       schedule row itself (see idempotency design below), NOT a fresh
       UUID -- so a worker crash-and-retry of the SAME schedule row always
       produces the SAME key, safely replaying via the existing unique-
       constraint-based replay logic already built this session.
     - INSERT post_groups (idempotency_key, payload_hash, ...)
       - on unique violation: rollback, read winning row (existing
         replay-safe pattern), treat as already-prepared, skip to step 5
         with the existing group.
     - INSERT publishing_jobs per channel, status='pending'
     - assert job count == channel count
   [Transaction B: COMMIT]
   UPDATE studio_scheduled_posts SET status = 'publishing', post_group_id = $1
   (new FK column, see §12 migration proposal)

5. Provider calls -- OUTSIDE any transaction, exactly like publishing/post/
   route.ts already does. Promise.allSettled across channels. Each channel,
   on success: UPDATE publishing_jobs SET status='posted', facebook_post_id=...
   On failure: UPDATE status='failed', error_message=...
   (Instagram's 3-step container flow happens entirely inside this one
   publishToChannel() call per channel -- see §1's finding.)

6. Aggregate: read publishing_jobs for the post_group, compute
   published/partially_failed/failed using the SAME precedence already live
   in marketing/calendar's CTE.

7. UPDATE studio_scheduled_posts SET status = <aggregate>, completed_at = NOW()

8. Notification dispatch (see §11) -- best-effort, never blocks/rolls back
   the schedule's own terminal state if it fails.

9. Audit log row(s) written (see §9) -- one per meaningful transition, not
   just the terminal one.

10. Worker moves to the next claimed row / next poll tick. No explicit
    "unlock" step needed -- the claim IS the lock (status != 'scheduled'
    means no other worker's claim query will select it again), and
    SKIP LOCKED means a genuinely crashed worker's uncommitted claim
    transaction (if it never got to step 2's commit) simply isn't visible
    to anyone, so nothing needs releasing.
```

### Crash-window analysis

| Crash point | Result | Safe? |
|---|---|---|
| Before claim (step 1-2) | Row still `scheduled`, next poll picks it up | ✅ Safe, no side effect happened |
| After claim commits, before pre-flight (step 3) | Row stuck at `claimed` forever — **needs a sweeper** (same gap class as the retry endpoint's `retrying`-stranding, disclosed and accepted as a known limitation per the request) | ⚠️ Needs a "claimed but stale" recovery sweep (see §12 known limitation) |
| After pre-flight, before group/job transaction (step 4) | Same as above — still `claimed`, nothing committed to `post_groups` yet | ⚠️ Same sweeper covers it |
| After group+jobs commit, before/during provider calls (step 5) | `post_groups`/`publishing_jobs` exist with `status='pending'`, schedule row shows `publishing`. Next worker pass (via the sweeper, not the normal poll — this row is no longer `scheduled`) must resume by finding the existing group via the deterministic idempotency key and re-attempting only the still-`pending` jobs. **This is new work beyond what post-now's route needed**, because post-now never resumes (a crashed HTTP request just fails and the human retries manually) — a worker has no human in the loop to notice and retry, so it must explicitly resume. Flagged as a genuine design requirement, not solved by copy-pasting post-now's code as-is. | ⚠️ Requires resume logic, not just replay logic |
| Provider succeeded, crash before `facebook_post_id` UPDATE | **Updated by decision 8 (2026-08-22)**: the worker can't distinguish this from "provider never got the request" once the process is gone — on resume, the job is explicitly set to `needs_review`, not left silently `pending` and not marked `failed`. Still a genuine crash-window gap (the worker cannot know for certain without reconciliation, §6), but it is now a **visible, surfaced state a human must clear**, not a silent one. Where full automatic reconciliation isn't available for a platform, this is where it stops — resolved by the Owner checking the platform directly, per decision 8's explicit warning requirement. | ⚠️ Surfaced via `needs_review`, resolution may still require manual platform check |
| Some channels succeeded, then crash | Those jobs correctly show `posted`; remaining channels stay `pending`/become `needs_review` on resume per the row above; resume logic must skip already-`posted` jobs and only touch not-yet-resolved ones — this is exactly what "retry only the failed channel" already does for the retry endpoint, extended to "resume only the not-yet-attempted or ambiguous channel" | ✅ Solvable with the resume logic above, `needs_review` channels excluded from auto-retry |
| Database unavailable | Any step simply throws; whatever was already committed stays committed (Postgres's own guarantee); the worker run fails cleanly, next poll retries from wherever the row's stored status says it is | ✅ Safe by construction, once resume logic exists |
| Token expired between schedule time and claim time | Caught in step 3 pre-flight → `blocked`, never reaches the provider | ✅ Safe |
| Provider timeout | **Updated by decision 1 & 8**: a timeout/dropped-connection/ambiguous response sets the channel to `needs_review`, never auto-retried — the classification is no longer "retriable vs. definitive" alone (this session's client-side pattern), it's now a three-way split: *confirmed not-posted* (auto-retry allowed), *confirmed failed for a permanent reason* (blocked, no retry), *ambiguous* (`needs_review`, human must confirm before any retry). See §6 for the full rule. | ✅ Explicit three-way handling now, not just "leave it pending" |
| Provider rate limit (Meta 4xx/subcode for rate limiting) | Confirmed not a hard failure — backoff+retry per §6, since a rate-limit response is by definition a *confirmed* "not posted this attempt," not ambiguous | ✅ Covered by retry policy, auto-retry-eligible |

---

## 6. Retry policy — CONFIRMED (decisions 1 & 8, 2026-08-22)

- **Max attempts**: **3** automatic attempts per channel job, confirmed — mirrors `AUTO_RETRY_MAX_ATTEMPTS = 3` already established for Marketing Workflows.
- **Backoff**: exponential with jitter (e.g. 1min, 5min, 20min ± random 0-30s) — standard practice, avoids a thundering-herd retry of many jobs that all failed at the same instant (e.g. a Meta outage).
- **Outcome classification is now a strict three-way split** (decision 8 refines what was previously a two-way retriable/not split):
  1. **Confirmed not-posted** (e.g. a clean validation error from Meta, a clear rate-limit response, a clean 5xx where the response body itself confirms nothing was created) → auto-retry eligible, subject to the 3-attempt cap and backoff above.
  2. **Confirmed permanent failure** (auth/permission errors — expired/revoked token, insufficient permission, page unpublished) → **never auto-retried**, per your explicit instruction. Goes straight to `blocked`, requiring the Owner to reconnect the account, same as `connection_expired` already surfaces today for other flows.
  3. **Ambiguous / cannot confirm** (timeout, dropped connection, any response that doesn't clearly say "created" or "not created") → **`needs_review`** (new `publishing_jobs.status` value, §3/§12). **Never auto-retried, ever, full stop.** The UI must show an explicit warning that the Owner should verify directly on Facebook/Instagram *before* manually retrying, specifically to prevent a manual retry from creating a real duplicate post.
- **Channel independence**: retry is always scoped to one `publishing_jobs.id`, reusing the existing atomic-claim endpoint's exact mechanism — never touches sibling channels.
- **Manual vs. auto**: auto-retry is the sweep described above, capped at 3, and **only ever applies to case 1 above** (confirmed not-posted) — `needs_review` and `blocked` jobs are structurally excluded from the auto-retry sweep's claim query, not merely skipped by convention. Manual retry is the Owner clicking a button in Agenda CMO; for a `needs_review` job specifically, that button is gated behind the mandatory warning above, not a plain one-click action.
- **Duplicate prevention**: the atomic claim (`UPDATE ... WHERE status='failed'`) already proven this session is the mechanism for case-1 retries — reused as-is. `needs_review` jobs use a *different* claim predicate (`WHERE status='needs_review'`) specifically so they can never be swept up by the same query that handles ordinary `failed` retries.
- **Reconciliation** (decision 8, refined from "stretch item" to a scoped requirement): automatic reconciliation (querying the provider for its own recent posts to resolve an ambiguous outcome before it's even shown to the Owner) is **only attempted for a provider whose API reliably supports it** — not built as a blanket mechanism across both platforms speculatively. Facebook/Instagram's actual reconciliation reliability needs to be confirmed against real (non-Production) API behavior before this is scoped further — flagged, not assumed, since this document's own survey never tested this live (§13 testing plan, mocked only). Where reconciliation isn't reliably available, `needs_review` simply stays manual, indefinitely, until the Owner clears it — that's an accepted, disclosed outcome, not a gap to silently paper over.
- **Hard Production gate (decision 8)**: round 7 (crontab activation, §14) may not proceed while any code path still auto-retries a `needs_review`/ambiguous outcome. This is checked as part of round 7's own go/no-go review, not enforced by a runtime assertion in the worker itself.

---

## 7. Cancellation and schedule editing — decisions 3 & 4 CONFIRMED

| Question | Confirmed/proposed behavior | Basis |
|---|---|---|
| Edit caption/channel/time until when? | Only while `status = 'scheduled'` (not yet claimed) | Once claimed, the worker may already be mid-transaction; editing underneath it is a race |
| Cancel until when? | Same — only `scheduled`. Once `claimed`/`publishing`, cancellation must instead be "stop retrying," not "undo," since a post may already be live | Matches the "no rollback of channels that already succeeded" principle from the Post-now round |
| Worker claims + Owner cancels at the same instant | The claim's `UPDATE ... WHERE status='scheduled'` and a cancel's `UPDATE ... WHERE status='scheduled'` race on the same row via Postgres's row lock — whichever commits first wins, the other's `WHERE` clause simply matches 0 rows and gets a clean "already claimed" / "already cancelled" response. No new mechanism needed — the same atomic-conditional-UPDATE pattern already used everywhere this session. | Proven pattern, not new |
| Editing changes the idempotency key? | **Yes, must** — the deterministic key (see §5) is derived from the row's own content (channel set, asset, caption, time); changing any of those must produce a different key, or an edit-then-claim race could replay stale content. This mirrors exactly why the client-side idempotency signature (built this session) includes every one of those fields. | Direct extension of decided design |
| Asset deleted / account disconnected with pending schedules — **DECIDED, decision 3** | **No longer silent.** The delete/disconnect endpoint must first query for affected `studio_scheduled_posts` rows (`status IN ('scheduled','blocked')`, not yet `claimed`+), show the Owner a warning listing exactly which schedules would be affected, and require explicit confirmation before proceeding — a real application-level check inserted before today's DB-level `ON DELETE CASCADE` is ever reached, not a schema change (the CASCADE itself stays, as the actual deletion mechanism once confirmed). This is new UI/route work for `src/app/api/app/publishing/accounts/[id]/route.ts` and whichever route deletes a `studio_assets` row — not yet located/confirmed which route that is, needs its own survey pass when this round starts. | Confirmed via live schema read (§1); behavior change confirmed by Owner |
| Package (plan) lapsed/downgraded before scheduled time — **DECIDED, decision 4** | The worker's pre-flight check (§5 step 3) blocks it: `status='blocked'`, `error_message` explains the plan issue, and the UI shows a CTA linking to the billing/packages page. **Never auto-posts regardless of plan state.** This is stricter than "should it still fire" — the Owner's decision is unconditionally "no." | New design surface, now confirmed, not a pricing-policy question anymore |

---

## 8. Timezone

- **Storage**: already correct — `TIMESTAMPTZ`, effectively UTC, confirmed live. No change needed here.
- **Display**: should read `tenants.timezone` (the real column that exists) instead of `AgendaCmoView.tsx`'s current hardcoded `"Asia/Bangkok"` — a genuine, confirmed gap, proposed as an in-scope UI fix for this feature (not schema work).
- **DST**: Postgres's `TIMESTAMPTZ` + `AT TIME ZONE <tenant.timezone>` handles DST correctly for any zone that observes it, same reasoning already applied client-side this session (`Intl.DateTimeFormat` computed at the specific instant, not "now"). Thailand itself has no DST, but the design must not assume that, per your own earlier instruction on this exact point.
- **Tenant changes their own timezone**: proposed — a schedule's stored `scheduled_at` (UTC) never changes; only its *display* changes, immediately, the next time it's rendered. This is the only behavior consistent with UTC storage — no migration or backfill needed for a timezone preference change.
- **Minimum lead time**: this session already built a 5-minute client-side floor (`MIN_SCHEDULE_LEAD_MINUTES`) for a reason that was purely aspirational until now ("no worker exists yet to actually need this") — it becomes load-bearing once the worker exists. Propose keeping 5 minutes as the floor, revisited once real usage data on 1-minute-poll latency exists.
- **Clock skew**: the worker and Postgres should use the same time source — since everything already runs through Postgres's own `NOW()` for comparisons (not the Node process's `Date.now()`), skew between the app container and the DB server is the only remaining risk, and is outside this plan's control (infra-level NTP, not app code).
- **Overdue during deploy/restart**: because polling is stateless (no in-memory queue, no lost timers), a schedule that becomes due while the container is restarting for a deploy is simply picked up by the next poll tick after restart — no special catch-up logic needed **as long as restarts are short relative to the polling interval**, which they are (this session's own deploys restart in ~3-5 seconds).
- **Catch-up window**: proposed — no special catch-up logic, specifically. A schedule found by the poll query with `scheduled_at` far in the past (e.g. system was down for hours) is still just "overdue," handled identically to one that's 2 minutes overdue — same claim/execute path, just later than intended. Flag in §13: should there be a maximum staleness beyond which an overdue schedule is auto-blocked instead of silently posted very late (e.g. "don't post a promotional caption 6 hours late without asking")? This is a product call, not an engineering default.

---

## 9. Security

- **Tenant isolation**: every query the worker runs must carry an explicit `tenant_id` predicate — there is no session-derived scoping available to a cron-triggered process (confirmed gap in the existing pattern, not new). The worker processes many tenants' rows in one sweep by design (matches `retryFailedMarketingWorkflows`'s own "runs across every tenant at once" precedent) — the isolation guarantee is "row A's operations never read/write row B's tenant's data," enforced by always keying queries off the claimed row's own `tenant_id`, not by any cross-tenant filter at the entry point.
- **Worker authentication**: reuse `isAuthorizedCronRequest`/`CRON_SECRET` exactly as-is — proven pattern, no new secret type needed.
- **Internal endpoint protection**: the new `/api/system/publishing/auto-publish-scheduled-posts` (or similar) route **must** be added to `isPublicPath()` in `proxy.ts` — given three prior incidents from exactly this omission, propose this specific line item be checked twice (by two different people/passes) before this ships, not left to a single reviewer.
- **Token encryption/access**: reuse `decryptToken`/`access_token_ciphertext`/`access_token_iv` exactly as post-now and retry already do — no new access pattern.
- **Never log tokens**: the worker's structured logs must follow the same discipline already visible in `publishToChannel`'s own error logging (which logs `pageId`/`absoluteMediaUrl`/error, deliberately never the token) — carry this convention forward explicitly.
- **SSRF/file URL safety**: reuse `readMediaFileFromUrl`'s existing `/media/`-prefix + path-resolution guard exactly as retry does — no new file-access code path needed.
- **Asset ownership**: `studio_scheduled_posts.tenant_id` and `studio_assets.tenant_id` must match before use — the pre-flight check (§5 step 3) should verify this explicitly rather than trusting the FK alone (a belt-and-suspenders check, since the FK only guarantees the row exists, not that a later data issue hasn't decoupled the tenant fields — cheap to check, cheap insurance).
- **RBAC for schedule/edit/cancel/retry**: reuse the existing Owner-session pattern (`requireOwnerUser`/`resolveAuthorizedTenantId`) for every Owner-facing endpoint — no new role model needed, this isn't a new permission surface, just new actions within the existing Owner scope.
- **Audit log — CONFIRMED scope (2026-08-22)**: new table (§12), and its `event_type` values must explicitly cover, at minimum: **claim, publish attempt (per channel), retry (auto and manual, distinguished), blocked (with which reason), cancel, and manual action** (any Owner-initiated action: edit, cancel, "post now"/"pick new time" from the 15-min-overdue flow, re-confirmation of a pre-existing row). Enough detail (who/what/when/why) to answer "what happened to this schedule" after the fact without guessing from `publishing_jobs.error_message` alone.
- **Rate limiting**: two angles — (a) per-tenant concurrency limit inside the worker itself (don't let one tenant's 50 simultaneous due schedules starve every other tenant's due schedules in the same sweep — propose a per-tenant cap per sweep, same shape as `MAX_PER_SWEEP`), and (b) respecting Meta's own rate limits, handled by the retry/backoff policy in §6, not a new mechanism.
- **Replay protection**: this is exactly what the deterministic idempotency key + `UNIQUE` constraint already provides — no separate mechanism needed, direct reuse of this session's design.
- **Kill switch + dry-run mode — CONFIRMED design (kill switch = directive 4; dry-run = new 2026-08-22 requirement)**: a single `system_settings.auto_publish_mode` value with **three** states, not a plain boolean:
  - `'disabled'` (**default on creation** — confirmed) — worker exits at step 0 (§5) every tick, claims nothing, fully inert.
  - `'dry_run'` — worker runs the *entire* real pipeline (claim, pre-flight, `post_groups`/`publishing_jobs` creation, aggregate computation, audit log, notifications) against real data, except step 5's provider call is replaced with a simulated outcome that never reaches Meta — this is what "prove the whole pipeline end-to-end before any real post" (the new dry-run requirement) actually means: not a separate code path that skips half the system, but the real system with only the one external call swapped for a mock.
  - `'live'` — the real thing, real provider calls.
  - Checked at the top of every worker-endpoint invocation (§5 step 0), read from Postgres — flipping it takes effect within one poll cycle (≤1 minute), no restart, no deploy, matches the "stop it right now" requirement exactly. `'live'` is the round-7 activation itself (§14) — reachable only after rounds 1-6 are independently verified, including the decision-8 gate on ambiguous-outcome auto-retry.
  - Considered and rejected: an env-var-based switch, since flipping `.env` needs a container restart to take effect — not disqualifying on its own, but strictly worse than a DB flag for an emergency "stop now" lever, and the DB approach was already the stronger design before dry-run mode made a third state necessary anyway.

---

## 10. Agenda CMO UX proposal — decisions 5, 7 & 11 CONFIRMED

Statuses to render (mapping directly to §3's lifecycle): **Scheduled, กำลังโพสต์ (publishing), สำเร็จ (published), สำเร็จบางช่องทาง (partially_failed), ล้มเหลว (failed), ถูกบล็อก (blocked — reason-dependent copy, since `blocked` now covers connection issues, plan lapse, >15min overdue, and pre-existing-row re-confirmation), เลยกำหนด (overdue — computed, not stored, only for the <15-minute window), ยกเลิก (cancelled)**. Per-channel detail additionally needs **ต้องตรวจสอบก่อน (needs_review)** for the ambiguous-outcome case (decision 8).

Per-item behavior:
- **Group by schedule/post group**: once the worker links `studio_scheduled_posts.post_group_id` (new column, §12), grouping becomes a real join instead of the current fuzzy match — a direct improvement over today's 3-day-window caption-matching hack.
- **Expand for per-channel detail**: reuse the `LoggedPostGroupCard` expand/collapse pattern already built this session for the Marketing Calendar view — same interaction, same component shape, extended to cover `scheduled`/`publishing`/`needs_review` too.
- **Time + timezone shown**: fix the hardcoded-`Asia/Bangkok` gap (§8) as part of this work.
- **Human-readable error**: reuse `error_message` on `publishing_jobs`, already populated by `describePublishError` — no new error-formatting layer needed, just surfaced. `needs_review` items additionally need the mandatory decision-8 warning text ("ตรวจสอบบนแพลตฟอร์มก่อน retry") shown inline, not just in a tooltip.
- **Retry scoped to the failed channel**: reuse the existing retry endpoint/button exactly as-is. For `needs_review` specifically, the retry action is gated behind an explicit acknowledgment of the warning above (§6) — not the same one-click button `failed` gets.
- **Cancel/Edit before start**: new UI, gated to `status='scheduled'` per §7, including the new pre-delete/pre-disconnect warning dialog (decision 3).
- **15-minutes-overdue action set — CONFIRMED, decision 7**: a `blocked` row whose reason is "overdue" shows exactly three actions: **"โพสต์ตอนนี้"** (post now — re-enters the claim path as a fresh action), **"เลือกเวลาใหม่"** (pick a new time — resets `scheduled_at`, returns to `scheduled`), **"ยกเลิก"** (cancel). No other `blocked` reason gets this three-button treatment (a connection/plan-lapse block's remedy lives outside Agenda CMO — reconnect the account, or go to billing).
- **Pre-existing-row re-confirmation screen — CONFIRMED, decision 11, five mandatory contents**: every pre-existing `studio_scheduled_posts` row (launch-time sweep, §12) surfaces this screen before the Owner can re-activate it. Must explicitly show, per your instruction, verbatim requirements:
  1. That the system **will auto-publish** this (the actual consent statement — this is the whole point of the screen).
  2. Date and time.
  3. Timezone (reading `tenants.timezone`, per §8's fix).
  4. Channel(s) and destination account(s).
  5. The asset and caption that will be used.
  Only after this explicit re-confirmation does the row leave `blocked` and re-enter `scheduled`. This reuses the visual/interaction shell of `ConfirmDialog.tsx` (this session's shared accessible dialog component) rather than building a new one.
- **Open the real post**: `publishing_jobs.facebook_post_id` already exists — a real post URL can be constructed from it (`https://facebook.com/{id}` / Instagram's own permalink pattern) once a job is `posted`. Not currently rendered anywhere; new UI.
- **Retry history**: needs the new audit log (§9/§12) — today there's no record of *how many times* or *when* a job was retried, only its current state.
- **Actual worker processing time**: needs a `claimed_at`/`completed_at` pair on `studio_scheduled_posts` (§12) — today there's no timestamp for "when did the system actually act on this," only `created_at` (when the bookmark was made) and `posted_at` on the individual job.

### Growth+ gating impact — decision 5 CONFIRMED
Starter tenants see **summary status badges** in the ungated list view — Scheduled, Publishing, Published, Failed, Blocked — confirming this document's original recommendation. Advanced detail (the full calendar view, per-channel expand, retry history, "open real post," the `needs_review` warning flow) **remains Growth+-gated**, unchanged pricing boundary. This resolves the inconsistency flagged in the original 2026-08-21 draft: a Starter Owner can now at least tell *whether* their auto-published post succeeded, without gaining the richer Marketing-department calendar experience.

---

## 11. Notification

No existing system to extend (§1) — this is new design.

Proposed events: `schedule_due` (worker picked it up), `publishing_started`, `published`, `partially_failed`, `failed`, `blocked_connection`, `overdue` (crossed the grace window without being claimed — itself a signal something's wrong with the worker, not just the schedule).

| Event | In-app | Mali | LINE Morning Brief (future) | Email |
|---|---|---|---|---|
| `schedule_due` / `publishing_started` | No (too noisy, sub-minute) | No | No | No |
| `published` | Yes (Agenda CMO badge update is itself the notification for this one — no separate channel needed) | Optional — Mali could mention it proactively next time the Owner opens chat, but Mali has no proactive-push capability today (§1 finding), so this needs Mali's own capability extended first, out of scope here | Yes — natural fit for a daily digest | Not needed for success (avoid over-notifying) |
| `partially_failed` / `failed` / `blocked_connection` | Yes, prominent | Same caveat as above | Yes | Propose yes for these specifically — a failure the Owner might not check the app for deserves a push channel that already exists (email, via `resend.ts`, already wired) |
| `overdue` (worker-health signal) | No (this is an ops signal, not a product one) | No | No | **Route through the existing `sendSystemAlertEmail`/`sendSystemAlertLine` ops channel** (§1) — this is "the worker itself might be broken," which is exactly what that fixed-recipient channel already exists for, not a per-tenant notification |

Explicitly, per your instruction: **no real LINE/n8n wiring this round** — this table is a target design, not a build list.

---

## 12. Migration and rollback plan (proposal only — not implemented this round)

### New columns on `studio_scheduled_posts`
```sql
ALTER TABLE studio_scheduled_posts
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','claimed','publishing','published',
                       'partially_failed','failed','cancelled','blocked')),
  ADD COLUMN IF NOT EXISTS post_group_id BIGINT REFERENCES post_groups(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claimed_by TEXT,           -- worker instance identifier, for multi-worker debugging
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempt_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  -- Decision 11: when a pre-existing row's re-confirmation screen (§10) is
  -- completed, this records it -- distinguishes "never had to be asked"
  -- (a schedule created after auto-publish shipped) from "was asked and
  -- confirmed" (a legacy row the Owner explicitly re-approved), for audit
  -- purposes and so the launch-time sweep is provably a one-time thing.
  ADD COLUMN IF NOT EXISTS legacy_reconfirmed_at TIMESTAMPTZ;
```
All additive, all nullable or safely defaulted — existing rows get `status='scheduled'` which is exactly their current implicit meaning (a bookmark, not yet acted on) *before* the separate launch-time sweep (below) moves every one of them to `blocked` per decision 11. **Backward-compatible with the old app version**: an old server that doesn't know about `status` simply never reads/writes it, and its existing queries (`SELECT ... WHERE tenant_id = $1 ORDER BY scheduled_at`) keep working unmodified since no existing column is renamed or removed.

### New table: audit log
```sql
CREATE TABLE IF NOT EXISTS scheduled_post_events (
  id BIGSERIAL PRIMARY KEY,
  scheduled_post_id BIGINT NOT NULL REFERENCES studio_scheduled_posts(id) ON DELETE CASCADE,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- CONFIRMED minimum event_type coverage (2026-08-22): 'claimed',
  -- 'blocked' (with reason: connection/plan/overdue/legacy-reconfirm),
  -- 'publish_attempt' (per channel), 'job_posted', 'job_needs_review',
  -- 'job_failed', 'retried_auto', 'retried_manual', 'cancelled',
  -- 'manual_action' (edit/reschedule/legacy-reconfirm/15min-overdue choice)
  event_type TEXT NOT NULL,
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ON scheduled_post_events(scheduled_post_id);
CREATE INDEX ON scheduled_post_events(tenant_id, created_at DESC);
```
New table, purely additive, no interaction with old app versions at all (they simply never write to it).

### New table: kill switch + dry-run mode (directive 4 + 2026-08-22 dry-run requirement)
```sql
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO system_settings (key, value) VALUES ('auto_publish_mode', 'disabled')
  ON CONFLICT (key) DO NOTHING;
-- value is one of 'disabled' | 'dry_run' | 'live' -- see §9/§5 step 0.
```
A generic key/value table rather than a single-purpose column, since it's cheap to make reusable for the next operational toggle this app inevitably needs, without a second migration each time — but scoped narrowly here to exactly one row for this feature. Checked once per worker-endpoint invocation, before any row is claimed (§5 step 0). Ships `'disabled'` — the worker is inert by construction until this is explicitly moved to `'dry_run'` and then, only after a verified dry-run and the decision-8 gate clears, to `'live'`.

### Widen `publishing_jobs.status` — NOW REQUIRED (decision 8, reverses this document's original "not required")
```sql
ALTER TABLE publishing_jobs
  DROP CONSTRAINT publishing_jobs_status_check;
ALTER TABLE publishing_jobs
  ADD CONSTRAINT publishing_jobs_status_check
  CHECK (status = ANY (ARRAY['pending','retrying','posted','failed','needs_review']));
```
Same additive-in-effect pattern already used for the `retrying` value earlier this session (drop+recreate under the same constraint name, since Postgres has no `ALTER CONSTRAINT` for a `CHECK` list) — no existing row can currently hold `needs_review`, so this is safe, and the row-count/constraint-definition check that preceded the `retrying` migration should be repeated here before this ships, not assumed to still hold.

### Backfill
None needed for correctness on `studio_scheduled_posts` itself — every existing row is, by definition, a pre-worker bookmark, so `status='scheduled'` (the default) is already the semantically correct value for 100% of existing rows *at migration time*. The separate one-time overdue → `blocked` sweep (previous section) is a data-fixup step that must run *after* this migration but *before* the kill switch is ever flipped on — not part of the migration transaction itself, since it depends on "current time at go-live," not a fixed migration-time fact.

### Migration order
1. `studio_scheduled_posts` new columns (additive, includes `legacy_reconfirmed_at`)
2. `scheduled_post_events` new table (additive, depends on `studio_scheduled_posts` and `tenants` existing, which they already do)
3. `system_settings` new table + mode row, defaulted `'disabled'` (additive, independent of 1-2, order-agnostic relative to them)
4. `publishing_jobs.status` CHECK widened for `needs_review` (additive in effect, drop+recreate under the same constraint name — same pattern as this session's `retrying` migration)
5. *(data fixup, not a schema migration)* one-time sweep: **every** pre-existing `studio_scheduled_posts` row (not only overdue ones — decision 11) → `blocked`, reason `legacy_needs_reconfirmation`

### Rollback
Migrations 1-4 are pure additions — rollback is `DROP TABLE scheduled_post_events`, `DROP TABLE system_settings`, `ALTER TABLE studio_scheduled_posts DROP COLUMN status, DROP COLUMN post_group_id, ...`, and reverting `publishing_jobs_status_check` back to its 4-value list (safe only if no row is currently `needs_review` — check before rolling back, same caveat the `retrying` migration already documented). Safe at any point since nothing else references these new columns/tables (no other table gets a new FK pointing at `scheduled_post_events` or `system_settings`). Step 5 (the all-rows sweep) has no meaningful "rollback" beyond restoring from the pre-sweep backup snapshot (same backup discipline already used this session) — it's a one-time data correction, not a reversible schema change, so its own pre-production dry-run (below) matters more than a rollback plan for it.

### Handling existing rows before go-live — DECIDED, decisions 6 & 11 (supersedes the 2026-08-21 draft's open question)
**Every** pre-existing `studio_scheduled_posts` row — overdue or not — must go to `blocked` with reason `legacy_needs_reconfirmation` before the worker is ever allowed to touch it, per decision 11's strict reading of the consent principle. This is a stricter, simpler rule than the 2026-08-21 draft's two-tier proposal (which only forced overdue rows into `blocked` and would have let future-dated legacy rows fire silently at their original time) — decision 11 replaces that with one uniform rule. Concretely: a one-time migration-adjacent script (not a schema migration itself) walks every row with `status='scheduled'` as of go-live and sets it to `blocked`, `legacy_needs_reconfirmation`. A row only leaves `blocked` for this reason once the Owner completes the five-item re-confirmation screen (§10), which also stamps `legacy_reconfirmed_at`.

### Pre-production test list
- Every scenario in §13's testing plan, run against a real (non-Production) tenant with mocked provider calls
- A full dry-run of the all-rows→`blocked` sweep against a copy of the real `studio_scheduled_posts` table, to know exactly how many rows would be affected (and therefore how many Owners will see a re-confirmation screen) before running it for real
- Confirm the kill switch actually stops a mid-flight worker from claiming new rows within one poll cycle of being flipped, AND confirm `'dry_run'` mode genuinely never reaches `publishToChannel` (a real test — e.g. asserting on a call-count/spy at the mock boundary, not just a code read)
- Confirm an old (pre-migration) app version, if one were still running during a rolling deploy, doesn't error on the new columns (verify via the additive-migration discipline already used successfully three times this session)

---

## 13. Testing plan

- **Unit**: idempotency-key derivation (deterministic, same schedule row → same key across multiple calls); status-transition validity (no illegal jump, e.g. `cancelled` → `publishing`); aggregate-status computation reusing/extending the existing Marketing Calendar CTE tests.
- **Integration**: full claim → prepare → mock-provider-call → aggregate → notify sequence against a real Postgres (mirroring this session's `preparePostGroupAndJobs` test-script approach — a script that runs the exact SQL/logic sequence against the real dev DB with a mocked provider, never a real Facebook/Instagram call).
- **Concurrent worker tests**: N simulated workers polling the same due rows simultaneously — assert exactly one claims each row (`FOR UPDATE SKIP LOCKED` proof, same style as this session's 5-way concurrent `post_groups` insert test).
- **Crash/restart tests**: kill the process at each crash point in §5's table (simulated via injected exceptions, same technique as this session's transaction-rollback test script), assert no duplicate post_group/jobs and correct resumable state.
- **Duplicate prevention**: resubmitting the same schedule's claim after a simulated crash must never create a second `post_groups` row for it.
- **Partial failure**: 2 of 3 channels mocked to fail, assert `partially_failed`, assert the 3rd channel's retry doesn't touch the other 2.
- **Token expiry**: a schedule due for an account whose token expired between creation and claim time → `blocked`, never reaches the mock provider.
- **Rate limit**: mock provider returns a rate-limit error → job stays retriable, not immediately `failed`.
- **Timezone/DST**: a schedule created in a DST-observing timezone, spanning a DST transition between creation and due time, displays correctly (reuses this session's `formatTimezoneLabel`-style logic, extended to read `tenants.timezone`).
- **Schedule edit/cancel race**: concurrent edit-vs-claim and cancel-vs-claim, asserting the atomic-UPDATE-race pattern resolves cleanly (mirrors this session's idempotency-key race tests).
- **Multi-tenant isolation**: two tenants with due schedules in the same sweep, assert tenant A's worker run never reads/writes tenant B's rows.
- **Migration/backfill**: dry-run against a snapshot, verify row counts and default values match expectations, verify old-app-version compatibility.
- **Mock provider only, everywhere** — no automated test is permitted to call the real Facebook/Instagram API, per your explicit instruction; `publishToChannel` needs a mockable seam (likely a constructor-injected or module-mockable provider function) that doesn't exist as a clean seam today — flagged as a small, necessary refactor for testability, to be done alongside implementation, not this planning round.

---

## Deliverables 12-14 (monitoring, product decisions, and rollout)

### 12. Monitoring/alerting plan
- Structured logs per worker run: rows claimed, rows completed by outcome, rows blocked, duration.
- Alert (via the existing fixed-recipient `sendSystemAlertEmail`/`sendSystemAlertLine` ops channel) on: any row stuck `claimed`/`publishing` past a threshold (e.g. 10 minutes — the stranded-state sweep gap from §5), a sweep that errors before completing, a sweep that finds zero due rows for an implausibly long stretch (worker itself may be down/misfiring), and the exact same `isPublicPath` 401 class of failure that's now bitten three routes — propose adding this specific check ("is my own cron endpoint actually reachable") to the health-check story explicitly, given the track record.
- Reuse the same log-file-per-cron convention already established (`/var/log/<name>-cron.log`) for consistency with every existing job.

### 13. Product decisions — ALL 11 CONFIRMED (2026-08-22)
Every decision below is now settled. The table is kept as the durable record of what was decided and why — options/reasoning columns preserved as originally presented, "แนะนำ" column is now the Owner's actual confirmed choice in every row (rows 1-5, 7, 9, 10 matched this document's original recommendation; rows 2 and 11 did not — noted explicitly where the confirmed choice differs from what was proposed on 2026-08-21).

| # | เรื่องที่ต้องตัดสินใจ | ตัวเลือกทั้งหมด | แนะนำ | เหตุผล | ผลกระทบต่อ UX | ผลกระทบต่อข้อมูล/ระบบ | เลื่อนได้ไหม | ค่าเริ่มต้นปลอดภัยที่สุด |
|---|---|---|---|---|---|---|---|---|
| 1 | Auto-retry สูงสุดต่อ channel | 1 / 3 / 5 / ไม่จำกัด | **✅ CONFIRMED: 3** | ตรงกับ `AUTO_RETRY_MAX_ATTEMPTS` ของ Marketing Workflows ที่ Owner เคยยอมรับมาแล้ว — ไม่ต้องคิดเลขใหม่ | ผู้ใช้เห็นสถานะ "ล้มเหลว" เร็ว/ช้าต่างกันตามจำนวนรอบ retry | จำนวน provider call ต่อ job ที่ล้มเหลว | ได้ — ปรับเป็น config value ทีหลังได้โดยไม่กระทบ schema | 3 (ตัวเลขที่มี precedent จริงในระบบ) |
| 2 | Retry สำเร็จทีหลังควรพลิกสถานะ `partially_failed` → `published` ไหม | พลิกทันที (คำนวณใหม่ครั้งเดียวตอนนั้น) / ไม่พลิก (คงประวัติเดิม) / คำนวณสดตลอดแบบ post_groups | **✅ CONFIRMED: พลิกครั้งเดียวตอน retry สำเร็จทุก channel** (Owner เลือกตรงข้ามกับที่เอกสารฉบับ 2026-08-21 แนะนำไว้ — "ไม่พลิก") | Owner ต้องการให้สถานะสะท้อนผลจริงล่าสุดเสมอ ไม่ใช่ประวัติค้างที่ดูเหมือนล้มเหลวทั้งที่จริงสำเร็จแล้ว | Agenda CMO แสดงผลลัพธ์ล่าสุดถูกต้องหลัง retry ทุก channel สำเร็จ | ไม่มี schema เพิ่ม เป็น logic ตอน retry เท่านั้น (recompute ครั้งเดียวตอนนั้น ไม่ live-compute ต่อเนื่อง) | — | — |
| 3 | ลบ asset/ตัดการเชื่อมต่อบัญชีที่มี schedule ค้างอยู่ ควรเตือนก่อนไหม | เงียบ (พฤติกรรมปัจจุบัน, ON DELETE CASCADE) / เตือนแล้วให้ยืนยัน / บล็อกการลบถ้ามี schedule ค้าง | **✅ CONFIRMED: เตือนแล้วให้ยืนยัน** | ป้องกันการทำ schedule หายไปเงียบๆ โดยไม่ต้องบล็อกการลบทั้งหมด (ซึ่งอาจกระทบ workflow อื่น) | เพิ่ม 1 dialog ตอนลบ asset/ตัดการเชื่อมต่อ ถ้ามี schedule ค้าง | ต้อง query หา schedule ที่อ้างถึงก่อนลบจริง (query เพิ่ม ไม่ใช่ schema เปลี่ยน) | ได้ — ใช้พฤติกรรมเดิม (เงียบ) ไปก่อนได้ | เงียบ/CASCADE ตามเดิม (พฤติกรรมที่มีอยู่แล้ว ไม่ทำอะไรเพิ่มถือว่าไม่ regression) |
| 4 | Plan หมดอายุ/downgrade ก่อนถึงเวลา schedule ที่สร้างไว้แล้ว | โพสต์ต่อตามปกติ / บล็อกทันที / โพสต์ได้แต่ไม่โชว์ผลใน Agenda CMO ถ้า plan ไม่ครอบ | **✅ CONFIRMED: บล็อก (blocked) พร้อมเหตุผลชัดเจนและ CTA ไปหน้าแพ็กเกจ** | เพราะ Studio เองไม่ gate การสร้าง schedule อยู่แล้ว การปล่อยให้โพสต์ต่อทั้งที่ plan หมดจะขัดกับ pricing boundary ที่ Owner ต้องการคุมเอง | Owner เห็นเหตุผลชัดว่าทำไมไม่โพสต์ ไม่ใช่ error เงียบ | ต้อง query tenant.plan ตอน pre-flight check (§5 step 3) — ไม่มี schema เพิ่ม | ได้ — เป็น product/pricing call แท้ๆ ไม่กระทบ core worker | บล็อก (ปลอดภัยกว่าโพสต์ไปแล้วขัดกับนโยบายราคา) |
| 5 | Starter ควรเห็น status badge (ไม่ใช่ calendar เต็ม) ใน list view ที่ไม่ถูก gate ไหม | เห็นเฉพาะ bookmark เหมือนเดิม (ไม่เห็นผลลัพธ์เลย) / เห็น badge สรุปผล (scheduled/publishing/published/failed) / เห็นเต็มเหมือน Growth+ | **✅ CONFIRMED: เห็น badge สรุปผล** | เมื่อ auto-publish เป็นจริง Starter จะโพสต์ออกไปจริงโดยไม่มีทางรู้ผลเลยถ้าไม่ปรับ — ถือว่าไม่ใช่ฟีเจอร์ Marketing แต่เป็น "รู้ผลโพสต์ของตัวเอง" | Starter เห็นผลลัพธ์พื้นฐานของโพสต์ตัวเอง โดยยังไม่เห็น calendar/analytics เต็ม | ไม่มี schema เพิ่ม เป็นการปรับ UI/endpoint response เท่านั้น | ได้ — เป็น pricing-boundary call | เห็นเฉพาะ bookmark เหมือนเดิม (ไม่เปลี่ยน pricing boundary จนกว่าจะตัดสินใจ) |
| 6 | ~~Pre-existing overdue rows ตอนเปิดระบบ~~ | — | — | **ตัดสินใจแล้วโดย Owner directive 2**: เข้า `blocked` เสมอ ไม่โพสต์อัตโนมัติ | — | ต้องมี one-time sweep ก่อนเปิด kill switch (§12) | — | — |
| 7 | Schedule ที่เลยกำหนดมานานมาก ควรโพสต์ทันทีที่กลับมา หรือบล็อกให้ตรวจสอบก่อน | โพสต์ทันทีไม่ว่าจะช้าแค่ไหน / บล็อกถ้าเลยกำหนดเกิน threshold ให้ Owner เลือกเอง / ยกเลิกอัตโนมัติถ้าเลยเกิน threshold | **✅ CONFIRMED: threshold = 15 นาที พอดี → `blocked` พร้อม 3 ตัวเลือก: "โพสต์ตอนนี้" / "เลือกเวลาใหม่" / "ยกเลิก"** (Owner ยืนยัน threshold 15 นาทีตรงตามค่าเริ่มต้นปลอดภัยที่สุดที่เอกสารเสนอไว้ พร้อมระบุ UI 3 ปุ่มเพิ่มเติม) | โพสต์โปรโมชั่นที่ล้าสมัยไปแล้วโดยไม่ถามใครก่อน มีความเสี่ยงด้าน content มากกว่าความเสี่ยงด้าน engineering | Owner เห็น 3 ทางเลือกชัดเจนแทนที่จะเดาแทน | threshold คงที่ 15 นาที เป็น constant ไม่ใช่ schema ใหม่ (ดู §5 step 1b, §10) | — | — |
| 8 | Provider reconciliation และนโยบาย retry เมื่อผลลัพธ์คลุมเครือ | ดูรายละเอียดเต็มใน §6 | **✅ CONFIRMED (ปรับจากข้อเสนอเดิมอย่างมีนัยสำคัญ)**: (1) retry อัตโนมัติได้เฉพาะเมื่อยืนยันแล้วว่า provider ปฏิเสธหรือยังไม่โพสต์จริง (2) ผลลัพธ์คลุมเครือ (timeout/connection หลุด) ห้าม retry อัตโนมัติเด็ดขาด ใช้สถานะใหม่ `needs_review` ระดับ channel (3) ต้องมีคำเตือนให้ตรวจสอบบนแพลตฟอร์มก่อน manual retry (4) automatic reconciliation ทำเฉพาะ provider ที่มี API เชื่อถือได้ (5) **ห้ามเปิด Auto-publish Production หาก ambiguous outcome ยังถูก retry อัตโนมัติ — เป็น go/no-go gate ของรอบ 8 (crontab activation)** | ป้องกันโพสต์ซ้ำจริงบนแพลตฟอร์ม ซึ่งเป็นความเสี่ยงร้ายแรงกว่าการปล่อยให้ค้างรอตรวจสอบ | ผู้ใช้เห็นคำเตือนชัดเจนก่อน retry รายการที่คลุมเครือ | ต้อง widen `publishing_jobs.status` CHECK เพิ่ม `needs_review` (§12 — เปลี่ยนจากที่เอกสารเดิมบอกว่า "ไม่จำเป็น") | — | — |
| 9 | Threshold สำหรับแจ้งเตือนงานค้าง `claimed`/`publishing` | 5 / 10 / 30 นาที | **✅ CONFIRMED: 10 นาที** | นานพอที่จะไม่ false-alarm จาก Instagram's 3-step flow ที่ช้ากว่า Facebook ตามธรรมชาติ (§1 finding) แต่สั้นพอที่จะจับปัญหาจริงได้ทันการ | ไม่กระทบ Owner โดยตรง (เป็น ops alert) | เป็นแค่ threshold ใน query การแจ้งเตือน ไม่มี schema เพิ่ม | ได้ ปรับเลขทีหลังได้ง่าย | 10 นาที |
| 10 | Poll interval | 1 / 5 / 15 นาที | **✅ CONFIRMED: 1 นาที** | ตรงกับที่อนุมัติในหลักการไปแล้ว (Cron ทุก 1 นาที) — ใส่ในตารางเพื่อให้ยืนยันอีกครั้งว่าตรงกับ "สัญญา" ที่จะสื่อสารกับ Owner จริง (เช่น "โพสต์ภายใน ~1 นาทีหลังเวลาที่ตั้งไว้") | ผู้ใช้รอผลไม่เกิน ~1 นาที | ความถี่ query ต่อฐานข้อมูล (เบา เพราะเป็น indexed WHERE scheduled_at <= NOW()) | ปรับได้ง่ายทีหลังโดยไม่กระทบ schema | 1 นาที (ตามที่อนุมัติแล้ว) |
| 11 | Pre-existing rows ที่ยังไม่เลยกำหนด (ไม่ overdue) ต้องผ่านการยืนยันสิทธิ์ใหม่เหมือนกันไหม | ต้องผ่าน `blocked`/re-confirm เหมือน overdue ทุกแถว / ปล่อยให้ยิงตามเวลาเดิมได้ | **✅ CONFIRMED: ทุกแถวที่มีอยู่ก่อนเปิดระบบ ต้อง `blocked` และให้ Owner ยืนยันใหม่ทั้งหมด** — ตรงกับ "ค่าเริ่มต้นปลอดภัยที่สุด" ที่เอกสารเสนอไว้พอดี พร้อมข้อกำหนดเนื้อหาหน้าจอยืนยันใหม่ 5 ข้อ (ดู §10) | ตีความหลักการ consent จาก directive 1 อย่างเข้มงวดที่สุด — ไม่มีแถวไหนถูกยกเว้น | Owner ทุกคนที่มี schedule ค้างอยู่ตอนนี้ (ไม่ว่า overdue หรือไม่) จะเห็นหน้าจอยืนยันใหม่ก่อนแถวนั้นกลับมาทำงานได้ | Sweep ก่อนเปิดระบบ (§12) กวาดทุกแถว ไม่ใช่แค่ overdue; เพิ่มคอลัมน์ `legacy_reconfirmed_at` | — | — |

### 14. Implementation rounds — 8 rounds (revised, dry-run round added 2026-08-22)

**Directive 3 (confirmed): crontab activation is a hard final gate, not just an ordering preference.** Round 8 may not start until every item in rounds 1-7 is independently verified, not merely "coded." Before *any* round starts, the uncommitted-file check (below) must be re-run and reported.

1. **Schema round**: `studio_scheduled_posts` new columns (incl. `legacy_reconfirmed_at`), `scheduled_post_events`, `system_settings`/mode migrations, and the `publishing_jobs.status` widen for `needs_review` (§12) — plus the testability refactor flagged in §13 (mockable `publishToChannel` seam). No worker logic yet, fully additive, reversible, deployable with zero behavior change. Mode ships `'disabled'`.
2. **Core worker round**: the claim → prepare → publish → aggregate sequence (§5) behind the new cron endpoint, registered in `isPublicPath()`, with resume-on-crash logic and the full three-way outcome classification (confirmed-not-posted / confirmed-failed / `needs_review`, §6) — checking `auto_publish_mode` at the top of every invocation. Tested against mocks/fixtures only, not yet wired into the real crontab.
3. **Retry-sweep round**: the capped auto-retry sweep (§6, `needs_review` structurally excluded from its claim query) plus the stranded-claim recovery sweep (§5's crash-window gap) plus the 15-minutes-overdue → `blocked` handling (§5 step 1b, decision 7).
4. **Agenda CMO UX round**: grouping by real `post_group_id`, new status badges (including Starter's summary set, decision 5), tenant-timezone display fix, `needs_review` warning UI, 15-min-overdue's three-action UI, retry-history/open-real-post UI (§10) — **plus, tied to directive 1**: the Schedule confirm-dialog copy change, which must ship no later than this round since directive 1 requires it to exist before real consent is valid for any *new* schedule created afterward.
5. **Consent/warning round**: the asset-delete / account-disconnect confirmation dialog (decision 3) and the pre-existing-row re-confirmation screen with its five mandatory contents (decision 11, §10) — kept separate from round 4 since both are new consent-critical UI surfaces that deserve their own focused review, not bundled into general UX polish.
6. **Notification round**: whichever subset of §11's event table your product decisions approve.
7. **Pre-launch data fixup + dry-run verification round**: the one-time all-rows→`blocked` sweep (decision 11, §12), a full dry-run of that sweep against a real snapshot, flipping `auto_publish_mode` to `'dry_run'` and verifying the complete pipeline end-to-end with zero real provider calls (new dry-run requirement), and every item in §12's pre-production test list. **This round's own explicit go/no-go checklist for round 8 must confirm, at minimum**: (a) no code path auto-retries a `needs_review` outcome (decision 8's hard gate), (b) the dry-run produced correct `post_groups`/`publishing_jobs`/audit-log rows with zero outbound calls, (c) the kill switch stops a live poll within one cycle, (d) the all-rows sweep's dry-run count and re-confirmation flow were reviewed.
8. **Crontab activation round**: the actual host crontab entry, flipping `system_settings.auto_publish_mode` to `'live'` — the only round that makes anything auto-publish for real. Gated on rounds 1-7 being independently verified complete, per directive 3. A one-line, easily-reversible change on its own (and reversible even faster via the kill switch alone, without touching crontab at all).

Each round gets its own typecheck/lint/build pass, its own test coverage, its own commit(s), its own uncommitted-file check (never bundling the still-uncommitted TikTok Shop/Commerce/Company work sitting in this working tree), and its own explicit approval gate before the next round starts — same discipline as every round this session.
