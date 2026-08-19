# Agenda CMO Auto-publish Worker — Implementation Plan

Status: **PLANNING ONLY**. No code changed, no migration applied, no cron created, no Facebook/Instagram API called for this document. Written 2026-08-21 after a live survey of the actual running system (schema inspected directly via `psql`, code read directly from `src/`, cron behavior confirmed via real log files) — every claim below is sourced from something verified this session, not assumed. Where the real system doesn't answer a question, that's stated explicitly rather than guessed.

## Owner approval status (2026-08-21)

**Approved in principle**: the overall architecture, and specifically **cron every 1 minute → internal endpoint → Postgres polling with `FOR UPDATE SKIP LOCKED`** (§4) as the worker approach.

**Not yet approved to build**: no worker code, no migration, no crontab entry until the Product Decisions in §13 are resolved.

**Four directives confirmed by the Owner this round** (not open decisions — binding requirements, incorporated throughout this document below):

1. **New explicit consent required before auto-publish is real.** The Schedule confirmation dialog today tells the Owner *"ระบบยังไม่โพสต์ให้อัตโนมัติ"* (§2) — that promise was the actual, real thing every existing `studio_scheduled_posts` row was created under. Turning the worker on without changing that promise would silently reinterpret a past click as something the Owner never agreed to. Concretely: the confirm-dialog copy must change for any *new* schedule created after the worker ships (to accurately say it *will* auto-publish), and every *pre-existing* row (created under the old promise) needs explicit handling before the worker is allowed to touch it — see directive 2, and the extended question raised under it below.
2. **Pre-existing overdue rows must never auto-publish on launch.** Any `studio_scheduled_posts` row whose `scheduled_at` has already passed by the time the worker goes live must land in a `blocked`/needs-review state, not be silently posted late in one big batch. Proposed implementation: reuse the existing `blocked` status (§3) rather than adding a 9th status — same meaning ("system found this but did not attempt it, a human must look"), distinguished only by `error_message`/reason text, keeping to the "no redundant status" instruction from the original brief.
   - **Extended question raised by directive 1, not yet answered — flagging for your confirmation, not deciding unilaterally**: directive 2 as literally stated covers *overdue* pre-existing rows. But directive 1's consent principle arguably applies just as much to a pre-existing row that is **not yet overdue** (still scheduled for a real future time) — it too was created under the old "you must come back and post manually" promise. Should ALL pre-existing rows (overdue or not) require the same `blocked`/needs-review treatment and a fresh explicit re-confirmation from the Owner before the worker will ever act on them — or only the overdue ones, with future-dated pre-existing rows allowed to auto-fire at their original time on the theory that the Owner will see the new UI (with its new copy) before that time arrives and can cancel if they don't want it? This is added to the decision table as **Decision 11**.
3. **Crontab activation is strictly the last step**, after migration, worker, retry/resume logic, and monitoring have all been verified — already matched this document's proposed rollout order (§14), now confirmed as a hard gate rather than a suggestion. §14 updated below to state this explicitly as a go/no-go checklist, not just an ordering preference.
4. **A kill switch is required**: the ability to stop auto-publishing immediately, without a new deploy. Design proposal added to §9 (Security) and §12 (Migration) below — not yet built, since this whole document is planning-only.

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
| `blocked` | worker found a hard blocker before even attempting (token dead, account gone, plan downgraded) — never reached the provider | Worker, pre-flight check |

That's 8 stored values — matching every value explicitly requested (`scheduled`, `claimed`, `publishing`, `published`, `partially_failed`, `failed`, `cancelled`), plus `blocked` (explicitly listed as "consider adding").

### Computed, never stored
- **`overdue`**: not a stored status — it's `status = 'scheduled' AND scheduled_at < NOW() - grace_period`, i.e. a *view* over the `scheduled` state, computed at read time both in the worker's own claim query and in the UI. Storing it as a real status would require a second writer racing the worker's own claim transition, exactly the "parent/child mismatch" risk the instructions warn against.
- **`retrying`**: already exists as a `publishing_jobs.status` value (per-channel). Nothing new needed at the schedule level — a schedule with a mix of `posted` and `retrying` jobs is naturally `partially_failed`-leaning until the retry resolves, using the same precedence the Marketing Calendar CTE already implements for `post_groups`.
- **Per-channel status**: always `publishing_jobs.status` directly, never duplicated onto the schedule row. The schedule's own `published`/`partially_failed`/`failed` are set **once, at the end of one worker run** (not continuously recomputed like `post_groups`' aggregate) — this is a deliberate, disclosed departure from Option A's "always compute live" principle, and the reasoning is in §12's product-decision list: a schedule's terminal outcome, once the worker has finished with it, shouldn't keep changing just because someone retries a channel three weeks later. A **decision is needed** on whether a later manual retry of one channel should flip `partially_failed` back to `published` — proposed default: yes, recomputed once more specifically at the moment of a manual retry's resolution (not continuously), so retrying a failed channel and succeeding correctly updates the schedule's terminal status without turning it back into a live-computed field.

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
1. Worker polls: SELECT id FROM studio_scheduled_posts
   WHERE status = 'scheduled' AND scheduled_at <= NOW()
   ORDER BY scheduled_at ASC LIMIT <batch size>
   FOR UPDATE SKIP LOCKED
   [Transaction A starts here]

2. Claim: UPDATE studio_scheduled_posts SET status = 'claimed', claimed_at = NOW()
   WHERE id = $1 AND status = 'scheduled'   -- re-check, not just trust step 1
   [Transaction A commits here -- claim is now durable]

3. Pre-flight checks (own read, no lock held): tenant still active, plan still
   whatever's required (see decision needed in §12 on whether scheduling itself
   needs a plan gate), social_account still exists and status='active' (not
   'inactive'), studio_asset still exists (file_url resolvable), access token
   decryptable and not expired.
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
| Provider succeeded, crash before `facebook_post_id` UPDATE | Job stuck `pending` with the post actually live — **accepted known limitation per your explicit instruction**, same as the already-disclosed post-now gap | ⚠️ Accepted, not solved this round |
| Some channels succeeded, then crash | Those jobs correctly show `posted`; remaining channels stay `pending`; resume logic (above) must skip already-`posted` jobs and only touch `pending` ones — this is exactly what "retry only the failed channel" already does for the retry endpoint, extended to "resume only the not-yet-attempted channel" | ✅ Solvable with the resume logic above |
| Database unavailable | Any step simply throws; whatever was already committed stays committed (Postgres's own guarantee); the worker run fails cleanly, next poll retries from wherever the row's stored status says it is | ✅ Safe by construction, once resume logic exists |
| Token expired between schedule time and claim time | Caught in step 3 pre-flight → `blocked`, never reaches the provider | ✅ Safe |
| Provider timeout | Ambiguous by definition — same classification problem this session already solved client-side for Post-now (retriable vs. definitive). The worker needs the SAME distinction: a timeout/5xx from Meta doesn't confirm the post didn't happen. Proposed: leave the job at `pending`/`retrying` rather than immediately marking `failed`, and let the retry policy (§6) decide when to actually give up. | ⚠️ Needs explicit ambiguous-outcome handling, mirroring the client-side pattern already built |
| Provider rate limit (Meta 4xx/subcode for rate limiting) | Should NOT be treated as a hard failure — needs backoff+retry (§6), not an immediate `failed` | ⚠️ Covered by retry policy |

---

## 6. Retry policy

- **Max attempts**: propose 3 automatic attempts per channel job, mirroring `AUTO_RETRY_MAX_ATTEMPTS = 3` already established for Marketing Workflows — reusing a number the Owner has already implicitly accepted once, not inventing a new one. **This is a product-decision candidate, not a unilateral pick** — flagged in §13.
- **Backoff**: exponential with jitter (e.g. 1min, 5min, 20min ± random 0-30s) — standard practice, avoids a thundering-herd retry of many jobs that all failed at the same instant (e.g. a Meta outage).
- **Retriable**: network errors, timeouts, 5xx from Meta, Meta's own rate-limit error codes, Instagram container stuck in `IN_PROGRESS` past a reasonable wait.
- **Never auto-retry**: authentication/permission errors (expired/revoked token, insufficient permission, page unpublished) — explicitly required by your instruction ("ห้าม retry authentication/permission error แบบไม่จำกัด"). These go straight to a **blocked/dead-letter** state requiring the Owner to reconnect the account, exactly like `connection_expired` already surfaces today for other flows.
- **Channel independence**: retry is always scoped to one `publishing_jobs.id`, reusing the existing atomic-claim endpoint's exact mechanism — never touches sibling channels.
- **Manual vs. auto**: auto-retry is the sweep described above, capped; manual retry is the Owner clicking a button in Agenda CMO, uncapped by the auto-retry counter (same distinction `marketing-workflow-retry.ts` already draws between its own cron cap and the Owner's manual override route).
- **Duplicate prevention**: the atomic claim (`UPDATE ... WHERE status='failed'`) already proven this session is the mechanism — reused as-is, no new idea needed.
- **Ambiguous provider responses**: treated as "don't know yet," not "failed" — see crash-window table above. Concretely: a job that got a network-level ambiguous outcome stays in a state that a bounded number of retries will resolve, rather than being marked `failed` on the first uncertain signal.
- **Reconciliation** (if the provider supports it): Meta's Graph API does let you query a Page's own recent posts. **Proposed as a stretch item, not required for v1**: for a job stuck ambiguously, a reconciliation check against the Page's post list (matching by caption/timestamp, same fuzzy-match technique `AgendaCmoView` already uses) could resolve "did it actually post" before blindly retrying. Flagged as a `nice-to-have` decision in §13, not assumed necessary.

---

## 7. Cancellation and schedule editing

| Question | Proposed behavior | Basis |
|---|---|---|
| Edit caption/channel/time until when? | Only while `status = 'scheduled'` (not yet claimed) | Once claimed, the worker may already be mid-transaction; editing underneath it is a race |
| Cancel until when? | Same — only `scheduled`. Once `claimed`/`publishing`, cancellation must instead be "stop retrying," not "undo," since a post may already be live | Matches the "no rollback of channels that already succeeded" principle from the Post-now round |
| Worker claims + Owner cancels at the same instant | The claim's `UPDATE ... WHERE status='scheduled'` and a cancel's `UPDATE ... WHERE status='scheduled'` race on the same row via Postgres's row lock — whichever commits first wins, the other's `WHERE` clause simply matches 0 rows and gets a clean "already claimed" / "already cancelled" response. No new mechanism needed — the same atomic-conditional-UPDATE pattern already used everywhere this session. | Proven pattern, not new |
| Editing changes the idempotency key? | **Yes, must** — the deterministic key (see §5) is derived from the row's own content (channel set, asset, caption, time); changing any of those must produce a different key, or an edit-then-claim race could replay stale content. This mirrors exactly why the client-side idempotency signature (built this session) includes every one of those fields. | Direct extension of decided design |
| Asset deleted before scheduled time | **Already handled by the existing FK** — `ON DELETE CASCADE` deletes the schedule row too, today, silently. Flagged in §13 as a product decision: is silent deletion acceptable, or should deleting an asset with pending schedules warn the Owner first (would require an application-level check before the DB delete, not a schema change)? | Confirmed via live schema read |
| Account disconnected before scheduled time | **Same** — `ON DELETE CASCADE` on `studio_scheduled_posts.social_account_id`. Same product-decision flag as above. | Confirmed via live schema read |
| Package (plan) downgraded/expired before scheduled time | **No existing mechanism blocks this today** — scheduling itself isn't plan-gated (§1 finding). Proposed: the worker's pre-flight check (step 3) is the natural place to decide whether a downgraded tenant's pending schedule should still fire — flagged as a product decision in §13, since "should a Starter tenant's already-created schedule still auto-publish" is a pricing-policy call, not an engineering one. | New design surface, explicitly flagged |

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
- **Audit log**: new table needed (§12) — every claim, every status transition, every retry, with enough detail (who/what/when/why) to answer "what happened to this schedule" after the fact without guessing from `publishing_jobs.error_message` alone.
- **Rate limiting**: two angles — (a) per-tenant concurrency limit inside the worker itself (don't let one tenant's 50 simultaneous due schedules starve every other tenant's due schedules in the same sweep — propose a per-tenant cap per sweep, same shape as `MAX_PER_SWEEP`), and (b) respecting Meta's own rate limits, handled by the retry/backoff policy in §6, not a new mechanism.
- **Replay protection**: this is exactly what the deterministic idempotency key + `UNIQUE` constraint already provides — no separate mechanism needed, direct reuse of this session's design.
- **Kill switch (Owner directive 4, confirmed requirement)**: must stop auto-publishing immediately without a new deploy. Two mechanisms compared:
  - *Env var, checked per-request*: simplest to reason about, but Node reads `process.env` at process start — flipping the value in `.env` requires at minimum a container restart to take effect. A restart isn't a "new deploy" (no rebuild, no image change) but it does interrupt the running process for a few seconds, and — more importantly for a KILL switch specifically — restarting is an extra manual step under time pressure exactly when the point is to stop something *right now*.
  - *DB-backed flag, checked at the top of every worker-endpoint invocation* (**recommended**): a single row (e.g. `system_settings(key, value)`, or a single `auto_publish_enabled BOOLEAN` column if a dedicated tiny table feels like overkill) read once per cron tick, before any row is claimed. Flipping it takes effect on the very next poll (≤1 minute), no restart, no deploy, and it can be flipped via a plain `UPDATE` — even a one-line SQL command run by hand in an emergency, which is exactly the kind of "stop it right now" lever the directive is asking for. This needs its own tiny migration (folded into §12's migration proposal below), but it's a single boolean, trivially additive and trivially reversible.
  - Recommended: the DB-backed flag. Proposed default value on creation: `false` (auto-publish OFF) — the worker ships dormant by construction, and turning it on is a deliberate, separate, auditable action (naturally satisfying directive 3's "crontab is the last step" even at the flag level, not just the cron-registration level).

---

## 10. Agenda CMO UX proposal

Statuses to render (mapping directly to §3's lifecycle): **Scheduled, กำลังโพสต์ (publishing), สำเร็จ (published), สำเร็จบางช่องทาง (partially_failed), ล้มเหลว (failed), ถูกบล็อกเพราะ connection (blocked), เลยกำหนด (overdue — computed, not stored), ยกเลิก (cancelled)**.

Per-item behavior:
- **Group by schedule/post group**: once the worker links `studio_scheduled_posts.post_group_id` (new column, §12), grouping becomes a real join instead of the current fuzzy match — a direct improvement over today's 3-day-window caption-matching hack.
- **Expand for per-channel detail**: reuse the `LoggedPostGroupCard` expand/collapse pattern already built this session for the Marketing Calendar view — same interaction, same component shape, extended to cover the `scheduled`/`publishing` states too (which today's `LoggedPostGroupCard` never had to represent, since nothing auto-published before).
- **Time + timezone shown**: fix the hardcoded-`Asia/Bangkok` gap (§8) as part of this work.
- **Human-readable error**: reuse `error_message` on `publishing_jobs`, already populated by `describePublishError` — no new error-formatting layer needed, just surfaced.
- **Retry scoped to the failed channel**: reuse the existing retry endpoint/button exactly as-is.
- **Cancel/Edit before start**: new UI, gated to `status='scheduled'` per §7.
- **Open the real post**: `publishing_jobs.facebook_post_id` already exists — a real post URL can be constructed from it (`https://facebook.com/{id}` / Instagram's own permalink pattern) once a job is `posted`. Not currently rendered anywhere; new UI.
- **Retry history**: needs the new audit log (§9/§12) — today there's no record of *how many times* or *when* a job was retried, only its current state.
- **Actual worker processing time**: needs a `claimed_at`/`completed_at` pair on `studio_scheduled_posts` (§12) — today there's no timestamp for "when did the system actually act on this," only `created_at` (when the bookmark was made) and `posted_at` on the individual job.

### Growth+ gating impact (report only — no pricing change proposed)
Today: Starter sees the **list** view of scheduled bookmarks (ungated) but not the **calendar**'s logged/published history (Growth+-gated), and can create a schedule at all (Studio itself isn't gated). Once auto-publish is real, a Starter tenant would be able to **schedule a post that actually goes out automatically**, while being unable to see its outcome in the calendar view (only the ungated list, which today shows no publish-outcome information at all — it's bookmark metadata only). **This is a real, sharpened version of an existing inconsistency, not a new one** — flagging for a product decision (§13): should the *list* view gain enough status detail (scheduled/publishing/published/failed, not the full calendar) to be useful to a Starter tenant even without Growth+, since otherwise a Starter Owner has no way to know whether their auto-published post actually went out? Proposed default: yes, the terminal status badge (not the rich calendar/expand UI) should be visible in the ungated list view, since "did my own post succeed" is arguably not a Marketing-department feature the way the aggregated calendar/history view is — but this is presented as a recommendation for your decision, not a unilateral pricing-boundary change.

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
  ADD COLUMN IF NOT EXISTS error_message TEXT;
```
All additive, all nullable or safely defaulted — existing rows get `status='scheduled'` which is exactly their current implicit meaning (a bookmark, not yet acted on). **Backward-compatible with the old app version**: an old server that doesn't know about `status` simply never reads/writes it, and its existing queries (`SELECT ... WHERE tenant_id = $1 ORDER BY scheduled_at`) keep working unmodified since no existing column is renamed or removed.

### New table: audit log
```sql
CREATE TABLE IF NOT EXISTS scheduled_post_events (
  id BIGSERIAL PRIMARY KEY,
  scheduled_post_id BIGINT NOT NULL REFERENCES studio_scheduled_posts(id) ON DELETE CASCADE,
  tenant_id BIGINT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,   -- 'claimed' | 'blocked' | 'job_created' | 'job_posted' | 'job_failed' | 'retried' | 'cancelled' | ...
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ON scheduled_post_events(scheduled_post_id);
CREATE INDEX ON scheduled_post_events(tenant_id, created_at DESC);
```
New table, purely additive, no interaction with old app versions at all (they simply never write to it).

### New table: kill switch (Owner directive 4)
```sql
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO system_settings (key, value) VALUES ('auto_publish_enabled', 'false')
  ON CONFLICT (key) DO NOTHING;
```
A generic key/value table rather than a single-purpose boolean column, since it's cheap to make reusable for the next operational toggle this app inevitably needs, without a second migration each time — but scoped narrowly here to exactly one row for this feature, not a general settings system to design now. Checked once per worker-endpoint invocation, before any row is claimed (§5 step 0, new). Ships with `auto_publish_enabled = 'false'` — the worker is inert by construction until this is explicitly flipped, which is itself a natural, auditable checkpoint ahead of directive 3's crontab-last gate.

### Widen `publishing_jobs.status`?
Not required — `pending`/`retrying`/`posted`/`failed` already cover everything the worker needs at the per-job level; the new lifecycle richness lives entirely on `studio_scheduled_posts`, not `publishing_jobs`.

### Backfill
None needed for correctness on `studio_scheduled_posts` itself — every existing row is, by definition, a pre-worker bookmark, so `status='scheduled'` (the default) is already the semantically correct value for 100% of existing rows *at migration time*. The separate one-time overdue → `blocked` sweep (previous section) is a data-fixup step that must run *after* this migration but *before* the kill switch is ever flipped on — not part of the migration transaction itself, since it depends on "current time at go-live," not a fixed migration-time fact.

### Migration order
1. `studio_scheduled_posts` new columns (additive)
2. `scheduled_post_events` new table (additive, depends on `studio_scheduled_posts` and `tenants` existing, which they already do)
3. `system_settings` new table + kill-switch row, defaulted `false` (additive, independent of 1-2, order-agnostic relative to them)
4. *(data fixup, not a schema migration)* one-time sweep: existing overdue `scheduled` rows → `blocked`

### Rollback
Migrations 1-3 are pure additions — rollback is `DROP TABLE scheduled_post_events`, `DROP TABLE system_settings`, and `ALTER TABLE studio_scheduled_posts DROP COLUMN status, DROP COLUMN post_group_id, ...`, safe at any point since nothing else references these new columns/tables by the time a rollback would be needed (no other table gets a new FK pointing at `scheduled_post_events` or `system_settings`). Step 4 (the overdue sweep) has no meaningful "rollback" beyond restoring from the pre-sweep backup snapshot (same backup discipline already used this session) — it's a one-time data correction, not a reversible schema change, so its own pre-production dry-run (below) matters more than a rollback plan for it.

### Handling existing overdue rows before go-live — DECIDED (Owner directive 2)
Pre-existing overdue rows (`scheduled_at` already past by the time the worker first goes live) must **never** auto-publish — they land in `blocked` with a distinguishing `error_message` (e.g. `"pre-existing overdue schedule from before auto-publish launch — needs manual review"`), reusing the existing `blocked` status rather than adding a new one. Concretely, the worker's own claim query (§5 step 1) should exclude rows overdue as of a fixed `AUTO_PUBLISH_LAUNCHED_AT` cutoff on its very first few runs — or, more simply and without needing a hardcoded launch timestamp anywhere: a one-time migration-adjacent script (not a schema migration itself) that walks every currently-overdue `scheduled` row and sets it to `blocked` with that reason text *before* the kill switch is ever flipped to `true`. Either approach needs to actually run before go-live, not just exist as an idea — added to the pre-production checklist below.

Whether this same treatment should extend to pre-existing rows that are **not yet overdue** is Decision 11 in §13 (raised by directive 1, not yet answered).

### Pre-production test list
- Every scenario in §13's testing plan, run against a real (non-Production) tenant with mocked provider calls
- A full dry-run of the overdue→`blocked` sweep against a copy of the real `studio_scheduled_posts` table, to know exactly how many rows would be affected before running it for real
- Confirm the kill switch actually stops a mid-flight worker from claiming new rows within one poll cycle of being flipped (a real test, not just a code read)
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

### 13. Product decisions needed from you
See the full table below (with options, recommendation, reasoning, UX impact, data/system impact, deferability, and safest default for each). Quick index:
1. Auto-retry max attempts per channel
2. Manual-retry-success flipping `partially_failed` back to `published`
3. Silent `ON DELETE CASCADE` on asset-delete / account-disconnect with pending schedules
4. Plan downgrade/lapse before scheduled time
5. Starter visibility of terminal status badges
6. ~~Pre-existing overdue rows on launch~~ — **DECIDED, Owner directive 2**: `blocked`, never auto-published (see §12)
7. Maximum staleness for a very-overdue schedule
8. Provider reconciliation (query Meta for the Page's own posts to resolve ambiguity)
9. Stranded-claim sweep threshold
10. Poll interval (proposed 1 minute)
11. **New** — whether pre-existing *non-overdue* rows also need the `blocked`/re-confirm treatment, or only overdue ones (Owner directive 1's consent principle, extended — raised above, not yet answered)

| # | เรื่องที่ต้องตัดสินใจ | ตัวเลือกทั้งหมด | แนะนำ | เหตุผล | ผลกระทบต่อ UX | ผลกระทบต่อข้อมูล/ระบบ | เลื่อนได้ไหม | ค่าเริ่มต้นปลอดภัยที่สุด |
|---|---|---|---|---|---|---|---|---|
| 1 | Auto-retry สูงสุดต่อ channel | 1 / 3 / 5 / ไม่จำกัด | **3** | ตรงกับ `AUTO_RETRY_MAX_ATTEMPTS` ของ Marketing Workflows ที่ Owner เคยยอมรับมาแล้ว — ไม่ต้องคิดเลขใหม่ | ผู้ใช้เห็นสถานะ "ล้มเหลว" เร็ว/ช้าต่างกันตามจำนวนรอบ retry | จำนวน provider call ต่อ job ที่ล้มเหลว | ได้ — ปรับเป็น config value ทีหลังได้โดยไม่กระทบ schema | 3 (ตัวเลขที่มี precedent จริงในระบบ) |
| 2 | Retry สำเร็จทีหลังควรพลิกสถานะ `partially_failed` → `published` ไหม | พลิกทันที (คำนวณใหม่ครั้งเดียวตอนนั้น) / ไม่พลิก (คงประวัติเดิม) / คำนวณสดตลอดแบบ post_groups | **พลิกครั้งเดียวตอน retry สำเร็จ** | ตรงกับพฤติกรรมจริงที่สุดโดยไม่ต้องทำ live-compute เต็มรูปแบบเหมือน post_groups (ซึ่งปริมาณงาน schedule ยังน้อย ไม่คุ้มสร้าง infra ซ้ำ) | Agenda CMO แสดงผลลัพธ์ล่าสุดถูกต้องหลัง retry | ไม่มี schema เพิ่ม เป็น logic ตอน retry เท่านั้น | ได้ | ไม่พลิก (คงค่าเดิมไว้ ปลอดภัยกว่าเงียบๆ เปลี่ยนสถานะที่ Owner อาจไม่ทันสังเกต) |
| 3 | ลบ asset/ตัดการเชื่อมต่อบัญชีที่มี schedule ค้างอยู่ ควรเตือนก่อนไหม | เงียบ (พฤติกรรมปัจจุบัน, ON DELETE CASCADE) / เตือนแล้วให้ยืนยัน / บล็อกการลบถ้ามี schedule ค้าง | **เตือนแล้วให้ยืนยัน** | ป้องกันการทำ schedule หายไปเงียบๆ โดยไม่ต้องบล็อกการลบทั้งหมด (ซึ่งอาจกระทบ workflow อื่น) | เพิ่ม 1 dialog ตอนลบ asset/ตัดการเชื่อมต่อ ถ้ามี schedule ค้าง | ต้อง query หา schedule ที่อ้างถึงก่อนลบจริง (query เพิ่ม ไม่ใช่ schema เปลี่ยน) | ได้ — ใช้พฤติกรรมเดิม (เงียบ) ไปก่อนได้ | เงียบ/CASCADE ตามเดิม (พฤติกรรมที่มีอยู่แล้ว ไม่ทำอะไรเพิ่มถือว่าไม่ regression) |
| 4 | Plan หมดอายุ/downgrade ก่อนถึงเวลา schedule ที่สร้างไว้แล้ว | โพสต์ต่อตามปกติ / บล็อกทันที / โพสต์ได้แต่ไม่โชว์ผลใน Agenda CMO ถ้า plan ไม่ครอบ | **บล็อก (blocked) พร้อมเหตุผลชัดเจน** | เพราะ Studio เองไม่ gate การสร้าง schedule อยู่แล้ว การปล่อยให้โพสต์ต่อทั้งที่ plan หมดจะขัดกับ pricing boundary ที่ Owner ต้องการคุมเอง | Owner เห็นเหตุผลชัดว่าทำไมไม่โพสต์ ไม่ใช่ error เงียบ | ต้อง query tenant.plan ตอน pre-flight check (§5 step 3) — ไม่มี schema เพิ่ม | ได้ — เป็น product/pricing call แท้ๆ ไม่กระทบ core worker | บล็อก (ปลอดภัยกว่าโพสต์ไปแล้วขัดกับนโยบายราคา) |
| 5 | Starter ควรเห็น status badge (ไม่ใช่ calendar เต็ม) ใน list view ที่ไม่ถูก gate ไหม | เห็นเฉพาะ bookmark เหมือนเดิม (ไม่เห็นผลลัพธ์เลย) / เห็น badge สรุปผล (scheduled/publishing/published/failed) / เห็นเต็มเหมือน Growth+ | **เห็น badge สรุปผล** | เมื่อ auto-publish เป็นจริง Starter จะโพสต์ออกไปจริงโดยไม่มีทางรู้ผลเลยถ้าไม่ปรับ — ถือว่าไม่ใช่ฟีเจอร์ Marketing แต่เป็น "รู้ผลโพสต์ของตัวเอง" | Starter เห็นผลลัพธ์พื้นฐานของโพสต์ตัวเอง โดยยังไม่เห็น calendar/analytics เต็ม | ไม่มี schema เพิ่ม เป็นการปรับ UI/endpoint response เท่านั้น | ได้ — เป็น pricing-boundary call | เห็นเฉพาะ bookmark เหมือนเดิม (ไม่เปลี่ยน pricing boundary จนกว่าจะตัดสินใจ) |
| 6 | ~~Pre-existing overdue rows ตอนเปิดระบบ~~ | — | — | **ตัดสินใจแล้วโดย Owner directive 2**: เข้า `blocked` เสมอ ไม่โพสต์อัตโนมัติ | — | ต้องมี one-time sweep ก่อนเปิด kill switch (§12) | — | — |
| 7 | Schedule ที่เลยกำหนดมานานมาก (เช่นระบบล่มหลายชั่วโมง) ควรโพสต์ทันทีที่กลับมา หรือบล็อกให้ตรวจสอบก่อน | โพสต์ทันทีไม่ว่าจะช้าแค่ไหน / บล็อกถ้าเลยกำหนดเกิน threshold (เช่น 1 ชม.) ให้ Owner ยืนยันเอง / ยกเลิกอัตโนมัติถ้าเลยเกิน threshold | **บล็อกถ้าเลยเกิน threshold ให้ Owner ยืนยันเอง** | โพสต์โปรโมชั่นที่ล้าสมัยไปแล้วหลายชั่วโมงโดยไม่ถามใครก่อน มีความเสี่ยงด้าน content มากกว่าความเสี่ยงด้าน engineering | Owner ได้เห็นและตัดสินใจเองสำหรับกรณีผิดปกติ ไม่ใช่ให้ระบบเดาแทน | ต้องมี threshold config ค่าหนึ่ง (ไม่ใช่ schema ใหม่ เป็น constant/config) | ได้ | บล็อกเสมอถ้าเลยกำหนดเกิน 15 นาที (อนุรักษ์นิยมที่สุด จนกว่าจะกำหนด threshold จริง) |
| 8 | Provider reconciliation (เช็คโพสต์จริงจาก Meta เพื่อยืนยันผลที่คลุมเครือ) | สร้างใน v1 นี้เลย / เลื่อนไปทำทีหลังเป็น stretch goal | **เลื่อนไปทำทีหลัง** | เป็น nice-to-have ที่เพิ่มความซับซ้อนจริง ในขณะที่ crash window ที่เหลือ (โพสต์สำเร็จแต่ไม่บันทึก ID) ถูกยอมรับเป็น known limitation อยู่แล้วตามที่ Owner สั่งไว้รอบก่อน | ไม่กระทบ UX รอบนี้ | ไม่มี schema/logic เพิ่มรอบนี้ | ได้ ชัดเจน | เลื่อนไปก่อน (ตรงกับที่ระบุไว้แล้วว่าห้ามสร้าง architecture ใหญ่รอบนี้) |
| 9 | Threshold สำหรับแจ้งเตือนงานค้าง `claimed`/`publishing` | 5 / 10 / 30 นาที | **10 นาที** | นานพอที่จะไม่ false-alarm จาก Instagram's 3-step flow ที่ช้ากว่า Facebook ตามธรรมชาติ (§1 finding) แต่สั้นพอที่จะจับปัญหาจริงได้ทันการ | ไม่กระทบ Owner โดยตรง (เป็น ops alert) | เป็นแค่ threshold ใน query การแจ้งเตือน ไม่มี schema เพิ่ม | ได้ ปรับเลขทีหลังได้ง่าย | 10 นาที |
| 10 | Poll interval | 1 / 5 / 15 นาที | **1 นาที** | ตรงกับที่อนุมัติในหลักการไปแล้ว (Cron ทุก 1 นาที) — ใส่ในตารางเพื่อให้ยืนยันอีกครั้งว่าตรงกับ "สัญญา" ที่จะสื่อสารกับ Owner จริง (เช่น "โพสต์ภายใน ~1 นาทีหลังเวลาที่ตั้งไว้") | ผู้ใช้รอผลไม่เกิน ~1 นาที | ความถี่ query ต่อฐานข้อมูล (เบา เพราะเป็น indexed WHERE scheduled_at <= NOW()) | ปรับได้ง่ายทีหลังโดยไม่กระทบ schema | 1 นาที (ตามที่อนุมัติแล้ว) |
| 11 | Pre-existing rows ที่ยังไม่เลยกำหนด (ไม่ overdue) ต้องผ่านการยืนยันสิทธิ์ใหม่เหมือนกันไหม | ต้องผ่าน `blocked`/re-confirm เหมือน overdue ทุกแถว / ปล่อยให้ยิงตามเวลาเดิมได้เพราะ Owner จะเห็น UI ใหม่ก่อนถึงเวลาอยู่แล้วและยกเลิกได้ | **ให้ Owner ตัดสินใจ — ไม่เสนอค่าเริ่มต้นแบบเอนเอียง เพราะเป็นหลักการ consent ที่ Owner เป็นผู้กำหนดเอง** | ขยายมาจาก directive 1 ของ Owner เอง ไม่ใช่สิ่งที่ควรเดา | กระทบ Owner ทุกคนที่มี schedule ค้างอยู่ตอนนี้ (แม้ยังไม่เลยกำหนด) โดยตรง | กำหนดว่าการ sweep ก่อนเปิดระบบ (§12) ต้องกวาดแค่ overdue หรือทุกแถว | ได้ แต่ควรตัดสินใจก่อนรอบ 6 (pre-launch sweep) เพราะกระทบ scope ของ sweep นั้นโดยตรง | ปลอดภัยที่สุด: ถือว่า **ทุกแถวที่มีอยู่ก่อนเปิดระบบ** ต้อง `blocked`/re-confirm เหมือนกันหมด (ตีความ consent หลักการอย่างเข้มงวดที่สุด จนกว่าจะได้รับการยืนยันเป็นอย่างอื่น) |

### 14. Implementation rounds

**Owner directive 3 (confirmed): crontab activation is a hard final gate, not just an ordering preference.** The rollout below is restructured as a go/no-go checklist — round 7 may not start until every item in rounds 1-6 is independently verified, not merely "coded."

1. **Schema round**: the `studio_scheduled_posts` columns, `scheduled_post_events`, and `system_settings`/kill-switch migrations (§12), plus the testability refactor flagged in §13 (mockable `publishToChannel` seam) — no worker logic yet, fully additive, reversible, deployable with zero behavior change. Kill switch ships defaulted `false`.
2. **Core worker round**: the claim → prepare → publish → aggregate sequence (§5) behind the new cron endpoint, registered in `isPublicPath()`, with the resume-on-crash logic, and checking the kill switch at the top of every invocation — tested against mocks/fixtures only, not yet wired into the real crontab (deployed but dormant).
3. **Retry-sweep round**: the capped auto-retry sweep (§6) plus the stranded-claim recovery sweep (§5's crash-window gap).
4. **Agenda CMO UX round**: grouping by real `post_group_id`, new status badges, tenant-timezone display fix, retry-history/open-real-post UI (§10) — **plus, tied to Owner directive 1**: the Schedule confirm-dialog copy change (from "the system does not auto-post" to accurately describing what auto-publish now does), which must ship no later than this round since directive 1 requires it to exist before real consent can be considered valid for any *new* schedule created afterward.
5. **Notification round**: whichever subset of §11's event table your product decisions actually approve.
6. **Pre-launch data fixup + verification round**: the one-time overdue→`blocked` sweep (§12, Owner directive 2), a full dry-run of it against a real snapshot, and every item in §12's pre-production test list (including the kill-switch live test) — this round produces the go/no-go evidence for round 7, it doesn't just run code.
7. **Crontab activation round**: the actual host crontab entry, flipping `system_settings.auto_publish_enabled` to `true` — the only round that makes anything auto-publish for real. Gated on rounds 1-6 being independently verified complete, per Owner directive 3. A one-line, easily-reversible change on its own (and reversible even faster via the kill switch alone, without touching crontab at all).

Each round gets its own typecheck/lint/build pass, its own test coverage, its own commit(s), and its own explicit approval gate before the next round starts — same discipline as every round this session.
