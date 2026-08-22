import {
  grantAutoPublishConsent,
  isPastOverdueThreshold,
  isSignificantCaptionChange,
  revokeAutoPublishConsent,
} from "@/lib/agenda-cmo-consent";
import { db } from "@/lib/db";
import { IdempotencyConflictError, isUniqueViolationOn } from "@/lib/idempotency";
import type {
  ScheduledPost,
  ScheduledPostDetail,
  ScheduledPostEventDetail,
  ScheduledPostJobDetail,
  ScheduledPostReviewStatus,
  ScheduledPostStatus,
} from "@/lib/studio-schedule-types";

// Server-only (imports db.ts/pg) -- never import this from a "use client"
// component, same convention as commerce.ts/owner-customers.ts. UI reaches
// this exclusively through /api/app/studio/scheduled-posts routes.

// Round 4 corrective audit (2026-08-26): thrown by createScheduledPost
// when a caller-supplied socialAccountId/studioAssetId doesn't resolve to
// a row the CALLING tenant actually owns, or resolves to an account
// that's no longer usable. Never trust a client-supplied id as
// automatically belonging to the caller's tenant -- every id is re-
// verified against the database inside the same transaction as the
// insert. Routes map this to the given HTTP status; message is always
// safe to show verbatim (no technical/DB detail).
export class ScheduleValidationError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ScheduleValidationError";
    this.status = status;
    this.code = code;
  }
}

type ScheduledPostRow = {
  id: string;
  tenant_id: string;
  social_account_id: string;
  page_name: string;
  platform: "facebook" | "instagram";
  account_status: "active" | "expiring_soon" | "inactive";
  studio_asset_id: string;
  file_url: string;
  studio_product_id: string | null;
  product_name: string | null;
  caption: string | null;
  scheduled_at: string;
  created_at: string;
  review_status: ScheduledPostReviewStatus;
  auto_publish_authorized_at: string | null;
  legacy_reconfirmed_at: string | null;
  status: ScheduledPostStatus;
  post_group_id: string | null;
  claimed_at: string | null;
  completed_at: string | null;
  attempt_count: number;
  error_message: string | null;
};

function mapScheduledPost(row: ScheduledPostRow): ScheduledPost {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    socialAccountId: Number(row.social_account_id),
    pageName: row.page_name,
    platform: row.platform,
    accountStatus: row.account_status,
    studioAssetId: Number(row.studio_asset_id),
    assetFileUrl: row.file_url,
    studioProductId:
      row.studio_product_id === null ? null : Number(row.studio_product_id),
    productName: row.product_name,
    caption: row.caption,
    scheduledAt: row.scheduled_at,
    createdAt: row.created_at,
    reviewStatus: row.review_status,
    autoPublishAuthorizedAt: row.auto_publish_authorized_at,
    legacyReconfirmedAt: row.legacy_reconfirmed_at,
    status: row.status,
    postGroupId: row.post_group_id === null ? null : Number(row.post_group_id),
    claimedAt: row.claimed_at,
    completedAt: row.completed_at,
    claimAttemptCount: row.attempt_count,
    errorMessage: row.error_message,
  };
}

const SCHEDULED_POST_SELECT = `
  SELECT
    sp.id, sp.tenant_id, sp.social_account_id, sa.page_name,
    sa.platform, sa.status AS account_status,
    sp.studio_asset_id, asset.file_url,
    sp.studio_product_id, sprod.name AS product_name,
    sp.caption, sp.scheduled_at, sp.created_at, sp.review_status,
    sp.auto_publish_authorized_at, sp.legacy_reconfirmed_at,
    sp.status, sp.post_group_id, sp.claimed_at, sp.completed_at,
    sp.attempt_count, sp.error_message
  FROM studio_scheduled_posts sp
  JOIN social_accounts sa ON sa.id = sp.social_account_id
  JOIN studio_assets asset ON asset.id = sp.studio_asset_id
  LEFT JOIN studio_products sprod ON sprod.id = sp.studio_product_id
`;

// Agenda CMO's list view -- oldest scheduled time first (soonest due),
// matching the Owner's "list view เรียงตามวันที่/เวลา" decision.
export async function listScheduledPosts(
  tenantId: number,
): Promise<ScheduledPost[]> {
  const result = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.tenant_id = $1 ORDER BY sp.scheduled_at ASC;`,
    [tenantId],
  );

  return result.rows.map(mapScheduledPost);
}

export type CreateScheduledPostInput = {
  socialAccountId: number;
  studioAssetId: number;
  studioProductId: number | null;
  caption: string | null;
  scheduledAt: string;
  // Idempotency (2026-08-20 audit pass): both optional, and always passed
  // together or not at all -- a request with neither behaves exactly as
  // before (old client build during rollout). See
  // studio_scheduled_posts.idempotency_key's own migration comment: scoped
  // per (tenant_id, social_account_id, idempotency_key) because one
  // multi-channel Schedule submission calls this once per selected
  // channel, reusing the SAME key across all of those calls.
  idempotencyKey?: string;
  payloadHash?: string;
  // Agenda CMO auto-publish worker, Round 4 (2026-08-25): consent is
  // mandatory for every new schedule -- the route rejects a request
  // without consentAccepted === true before this function is ever
  // called (see the route's own validation), so by the time this
  // function runs, consent has already been affirmatively given.
  // actorUserId is the session user's own id, resolved server-side by
  // the route -- never taken from the request body.
  actorUserId: number;
  // Round 4 corrective audit (2026-08-26): the client's own IANA timezone
  // at the moment the consent checkbox was confirmed -- one of the
  // consent fingerprint's own input fields (see grantAutoPublishConsent).
  timezone: string;
};

// Throws IdempotencyConflictError (never silently reuses stale content) if
// idempotencyKey collides with a prior row for this (tenant, account)
// whose payloadHash differs. On a matching replay, returns the EXISTING
// row instead of inserting a duplicate bookmark -- callers can tell which
// happened by comparing the returned id against what they expected, but
// most callers don't need to; the point is there's only ever one row.
// Consent is granted (auto_publish_authorized_at set, 'consent_granted'
// logged) only on the fresh-INSERT path -- a replay reuses the original
// row's original consent, it does not re-grant or re-log anything.
//
// Throws ScheduleValidationError if socialAccountId/studioAssetId don't
// resolve to a row THIS tenant owns, or the account is no longer usable
// (Round 4 corrective audit, 2026-08-26 -- previously neither id was ever
// re-verified against the caller's own tenant before the INSERT).
//
// Round 4 corrective audit (2026-08-26): the ownership checks, the
// INSERT, and the consent grant all run inside ONE transaction on ONE
// checked-out client -- a crash or error at any point rolls back
// everything, so a row can never end up inserted without its matching
// consent grant (or vice versa).
export async function createScheduledPost(
  tenantId: number,
  input: CreateScheduledPostInput,
): Promise<ScheduledPost> {
  const client = await db.connect();
  let newScheduledPostId: number | null = null;

  try {
    await client.query("BEGIN");

    const accountResult = await client.query<{
      tenant_id: string;
      platform: "facebook" | "instagram";
      status: "active" | "expiring_soon" | "inactive";
    }>(
      `SELECT tenant_id, platform, status FROM social_accounts WHERE id = $1;`,
      [input.socialAccountId],
    );
    const account = accountResult.rows[0];

    if (!account || Number(account.tenant_id) !== tenantId) {
      throw new ScheduleValidationError(
        404,
        "account_not_found",
        "ไม่พบบัญชีที่เลือก หรือบัญชีนี้ไม่ได้อยู่ในสิทธิ์ของท่าน",
      );
    }

    if (account.status === "inactive") {
      throw new ScheduleValidationError(
        409,
        "account_inactive",
        "บัญชีนี้ถูกตัดการเชื่อมต่อแล้ว กรุณาเชื่อมต่อบัญชีใหม่ก่อนตั้งเวลาโพสต์อัตโนมัติ",
      );
    }

    // TikTok Content Posting (2026-09-01): draft-to-inbox only, explicitly
    // NOT wired into the Agenda CMO auto-publish worker in this phase (out
    // of scope per the Owner's own build request -- only the manual
    // "Post now" flow in publishing/post/route.ts calls publishToChannel
    // for a tiktok account). The account_result type above still says
    // "facebook" | "instagram" for that reason; guarded here at the one
    // write path into studio_scheduled_posts so a tiktok social_account_id
    // can never actually reach the worker, not just hidden client-side in
    // StudioPostTab.tsx.
    if ((account.platform as string) === "tiktok") {
      throw new ScheduleValidationError(
        400,
        "platform_not_schedulable",
        "TikTok ยังไม่รองรับการตั้งเวลาโพสต์อัตโนมัติในเฟสนี้ กรุณาใช้ปุ่ม \"โพสต์\" แทน",
      );
    }

    const assetResult = await client.query<{ tenant_id: string }>(
      `SELECT tenant_id FROM studio_assets WHERE id = $1;`,
      [input.studioAssetId],
    );
    const asset = assetResult.rows[0];

    if (!asset || Number(asset.tenant_id) !== tenantId) {
      throw new ScheduleValidationError(
        404,
        "asset_not_found",
        "ไม่พบผลงานที่เลือก หรือผลงานนี้ไม่ได้อยู่ในสิทธิ์ของท่าน",
      );
    }

    const inserted = await client.query<{ id: string }>(
      `
        INSERT INTO studio_scheduled_posts (
          tenant_id, social_account_id, studio_asset_id, studio_product_id,
          caption, scheduled_at, idempotency_key, payload_hash
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id;
      `,
      [
        tenantId,
        input.socialAccountId,
        input.studioAssetId,
        input.studioProductId,
        input.caption,
        input.scheduledAt,
        input.idempotencyKey ?? null,
        input.payloadHash ?? null,
      ],
    );

    newScheduledPostId = Number(inserted.rows[0].id);

    await grantAutoPublishConsent(client, {
      scheduledPostId: newScheduledPostId,
      tenantId,
      actorUserId: input.actorUserId,
      socialAccountId: input.socialAccountId,
      studioAssetId: input.studioAssetId,
      caption: input.caption,
      platform: account.platform,
      scheduledAt: input.scheduledAt,
      timezone: input.timezone,
      isLegacy: false,
    });

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();

    if (
      newScheduledPostId === null &&
      input.idempotencyKey &&
      isUniqueViolationOn(
        error,
        "studio_scheduled_posts_tenant_account_idempotency_key_unique",
      )
    ) {
      return replayIdempotentScheduledPost(tenantId, input);
    }

    throw error;
  }

  client.release();

  const created = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
    [newScheduledPostId],
  );

  return mapScheduledPost(created.rows[0]);
}

async function replayIdempotentScheduledPost(
  tenantId: number,
  input: CreateScheduledPostInput,
): Promise<ScheduledPost> {
  const existing = await db.query<{ id: string; payload_hash: string | null }>(
    `
      SELECT id, payload_hash FROM studio_scheduled_posts
      WHERE tenant_id = $1 AND social_account_id = $2 AND idempotency_key = $3;
    `,
    [tenantId, input.socialAccountId, input.idempotencyKey],
  );

  const existingRow = existing.rows[0];

  if (!existingRow || existingRow.payload_hash !== input.payloadHash) {
    throw new IdempotencyConflictError(input.idempotencyKey as string);
  }

  const replayed = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
    [existingRow.id],
  );

  return mapScheduledPost(replayed.rows[0]);
}

export type UpdateScheduledPostInput = {
  scheduledAt: string;
  caption: string | null;
  // Agenda CMO auto-publish worker, Round 4 (2026-08-25): the session
  // user's own id, resolved server-side by the route -- never taken from
  // the request body. Only used if this edit ends up revoking consent
  // (see isSignificantCaptionChange below); unused otherwise.
  actorUserId: number;
};

// Agenda CMO's "แก้ไข/เลื่อนเวลา" action -- reschedule or edit the caption of
// an existing bookmark row. Still doesn't touch social_account_id/
// studio_asset_id/studio_product_id (channel/account/asset changes are
// only possible via cancel + recreate, which naturally starts a fresh
// row with no consent to inherit -- Round 4's own "changing channel must
// re-consent" requirement is satisfied by this pre-existing architectural
// limit, not by new code here).
//
// Round 4 corrective audit (2026-08-26): revokes consent on EITHER a
// significant caption change OR a scheduled_at change -- the original
// Round 4 pass only revoked on caption, reasoning that a time-only edit
// still authorizes "the same content to the same channel, just at a
// different moment". That reasoning didn't survive contact with the
// consent dialog's own copy, which explicitly shows and asks the user to
// confirm a specific date/time -- changing the time changes what was
// actually agreed to. This quick edit modal (EditScheduledPostModal.tsx)
// does not re-capture a fresh consent decision inline; revoking here
// simply returns the row to "legacy" (unconfirmed), and the Owner re-
// confirms it -- at the new time, with a fresh summary -- through
// /app/agenda-cmo/legacy-review, same path Round 4 already built for
// every other legacy row.
//
// Runs inside one transaction, locking the row first (FOR UPDATE) --
// Round 4 corrective audit item 4: a concurrent reconfirm and a
// concurrent edit against the SAME row must serialize through this lock
// rather than racing; whichever transaction commits first is what the
// other sees once it acquires the lock.
export async function updateScheduledPost(
  tenantId: number,
  scheduledPostId: number,
  input: UpdateScheduledPostInput,
): Promise<ScheduledPost | null> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const before = await client.query<{
      caption: string | null;
      scheduled_at: string;
      auto_publish_authorized_at: string | null;
    }>(
      `
        SELECT caption, scheduled_at, auto_publish_authorized_at
        FROM studio_scheduled_posts
        WHERE tenant_id = $1 AND id = $2
        FOR UPDATE;
      `,
      [tenantId, scheduledPostId],
    );

    if (!before.rows[0]) {
      await client.query("ROLLBACK");
      client.release();
      return null;
    }

    const captionChangedSignificantly = isSignificantCaptionChange(
      before.rows[0].caption,
      input.caption,
    );
    const scheduledAtChanged =
      new Date(before.rows[0].scheduled_at).getTime() !==
      new Date(input.scheduledAt).getTime();
    const hadConsent = before.rows[0].auto_publish_authorized_at !== null;

    const result = await client.query<{ id: string }>(
      `
        UPDATE studio_scheduled_posts
        SET scheduled_at = $3, caption = $4
        WHERE tenant_id = $1 AND id = $2
        RETURNING id;
      `,
      [tenantId, scheduledPostId, input.scheduledAt, input.caption],
    );

    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      client.release();
      return null;
    }

    if ((captionChangedSignificantly || scheduledAtChanged) && hadConsent) {
      await revokeAutoPublishConsent(client, {
        scheduledPostId,
        tenantId,
        actorUserId: input.actorUserId,
        reason: captionChangedSignificantly ? "caption_changed" : "scheduled_at_changed",
      });
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
    throw error;
  }

  client.release();

  const updated = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
    [scheduledPostId],
  );

  return mapScheduledPost(updated.rows[0]);
}

// Agenda CMO's "อนุมัติ" action (รอตรวจ -> อนุมัติแล้ว·ตั้งเวลา tab) -- see
// 20260817_add_review_status_to_studio_scheduled_posts.sql. Deliberately
// one-directional here (no "un-approve" endpoint) since nothing in the
// current UI needs to send an approved post back to pending; add one only
// if that need shows up for real.
export async function approveScheduledPost(
  tenantId: number,
  scheduledPostId: number,
): Promise<ScheduledPost | null> {
  const result = await db.query<{ id: string }>(
    `
      UPDATE studio_scheduled_posts
      SET review_status = 'approved'
      WHERE tenant_id = $1 AND id = $2
      RETURNING id;
    `,
    [tenantId, scheduledPostId],
  );

  if (result.rowCount === 0) {
    return null;
  }

  const updated = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
    [result.rows[0].id],
  );

  return mapScheduledPost(updated.rows[0]);
}

// No auto-publish exists (see the migration's own comment) -- this is the
// only way a row ever leaves this table, called once the Owner has
// manually posted it for real (or decided not to). Round 4 (2026-08-25)
// note, disclosed and left as-is rather than changed here: this is a real
// DELETE, and scheduled_post_events has ON DELETE CASCADE to this table
// -- cancelling a schedule destroys its consent audit trail along with
// every other event type, exactly like it always has for every other
// event type. Confirmed with the Owner as an accepted, disclosed
// limitation of this ALREADY-SHIPPED delete behavior -- changing it to a
// soft-cancel is out of Round 4's scope (Consent UI & Legacy
// Reconfirmation), not something this round decides on its own.
export async function deleteScheduledPost(
  tenantId: number,
  scheduledPostId: number,
): Promise<boolean> {
  const result = await db.query(
    `DELETE FROM studio_scheduled_posts WHERE tenant_id = $1 AND id = $2;`,
    [tenantId, scheduledPostId],
  );

  return (result.rowCount ?? 0) > 0;
}

// =====================================================================
// Agenda CMO auto-publish worker, Round 4 (2026-08-25): legacy
// reconfirmation. A schedule with auto_publish_authorized_at IS NULL --
// whether it's a genuinely pre-existing row (created before this round
// shipped) or, in principle, any row that somehow lacks consent -- shows
// up here until an Owner explicitly resolves it. "Legacy" is defined
// purely by the absence of consent, not by a creation-date cutoff -- see
// this round's own report for why a separate cutover marker isn't
// needed: every schedule created through the real UI from this point on
// always has consent granted at creation (mandatory, see
// createScheduledPost), so nothing new can ever legitimately land here.
// =====================================================================

export async function listLegacyScheduledPosts(
  tenantId: number,
): Promise<ScheduledPost[]> {
  const result = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.tenant_id = $1 AND sp.auto_publish_authorized_at IS NULL ORDER BY sp.scheduled_at ASC;`,
    [tenantId],
  );

  return result.rows.map(mapScheduledPost);
}

export type LegacyReconfirmResult =
  | { outcome: "not_found" }
  | { outcome: "overdue"; scheduledAt: string }
  | { outcome: "confirmed"; post: ScheduledPost }
  | { outcome: "already_confirmed"; post: ScheduledPost };

type LegacyRowForReconfirm = {
  id: string;
  social_account_id: string;
  studio_asset_id: string;
  caption: string | null;
  scheduled_at: string;
  auto_publish_authorized_at: string | null;
  platform: "facebook" | "instagram";
  account_tenant_id: string;
};

// Single-item legacy reconfirmation, optionally combined with a
// reschedule (the "เปลี่ยนเวลา" action IS this same call with a new
// scheduledAt -- both are consent-granting actions from the Owner's
// point of view, so one endpoint covers both rather than requiring two
// round-trips). The overdue check applies to whichever time is EFFECTIVE
// after this call (the new one if provided, else the existing one) --
// a reschedule that itself lands within the next 15 minutes is still
// rejected, same as any other overdue row would be.
//
// Round 4 corrective audit (2026-08-26): a genuine reschedule (a
// newScheduledAt that differs from the row's CURRENT scheduled_at) always
// grants a fresh consent (new fingerprint, new event) even if the row was
// already confirmed at its old time -- item 2's "reschedule requires
// fresh consent" rule. A retried/duplicated request -- no newScheduledAt,
// or a newScheduledAt equal to what the row is already at -- stays
// idempotent: if the row is already confirmed for that exact effective
// time, this returns "already_confirmed" without granting again or
// logging a duplicate event.
//
// Runs inside one transaction with the row locked (FOR UPDATE OF sp) --
// same race-condition contract as updateScheduledPost. Also re-verifies
// the row's social_account_id still belongs to THIS tenant (defense in
// depth against any pre-existing cross-tenant data; ordinary use can
// never produce such a row after this corrective audit's
// createScheduledPost fix) -- a mismatch is reported the same as
// "not_found", since from the caller's point of view it isn't a valid
// item for them to act on either way.
export async function reconfirmLegacySchedule(
  tenantId: number,
  scheduledPostId: number,
  params: { actorUserId: number; timezone: string; newScheduledAt?: string },
): Promise<LegacyReconfirmResult> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query<LegacyRowForReconfirm>(
      `
        SELECT sp.id, sp.social_account_id, sp.studio_asset_id, sp.caption,
               sp.scheduled_at, sp.auto_publish_authorized_at,
               sa.platform, sa.tenant_id AS account_tenant_id
        FROM studio_scheduled_posts sp
        JOIN social_accounts sa ON sa.id = sp.social_account_id
        WHERE sp.tenant_id = $1 AND sp.id = $2
        FOR UPDATE OF sp;
      `,
      [tenantId, scheduledPostId],
    );

    const row = existing.rows[0];

    if (!row || Number(row.account_tenant_id) !== tenantId) {
      await client.query("ROLLBACK");
      client.release();
      return { outcome: "not_found" };
    }

    const previousScheduledAt = row.scheduled_at;

    if (params.newScheduledAt) {
      await client.query(
        `UPDATE studio_scheduled_posts SET scheduled_at = $3 WHERE tenant_id = $1 AND id = $2;`,
        [tenantId, scheduledPostId, params.newScheduledAt],
      );
    }

    const effectiveScheduledAt = params.newScheduledAt ?? row.scheduled_at;

    if (isPastOverdueThreshold(effectiveScheduledAt)) {
      await client.query("ROLLBACK");
      client.release();
      return { outcome: "overdue", scheduledAt: effectiveScheduledAt };
    }

    const alreadyConfirmedAtThisExactTime =
      row.auto_publish_authorized_at !== null &&
      new Date(previousScheduledAt).getTime() === new Date(effectiveScheduledAt).getTime();

    if (!alreadyConfirmedAtThisExactTime) {
      await grantAutoPublishConsent(client, {
        scheduledPostId,
        tenantId,
        actorUserId: params.actorUserId,
        socialAccountId: Number(row.social_account_id),
        studioAssetId: Number(row.studio_asset_id),
        caption: row.caption,
        platform: row.platform,
        scheduledAt: effectiveScheduledAt,
        timezone: params.timezone,
        isLegacy: true,
      });
    }

    await client.query("COMMIT");

    const updated = await db.query<ScheduledPostRow>(
      `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
      [scheduledPostId],
    );

    return {
      outcome: alreadyConfirmedAtThisExactTime ? "already_confirmed" : "confirmed",
      post: mapScheduledPost(updated.rows[0]),
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type BulkReconfirmOutcome =
  | { id: number; outcome: "confirmed" }
  | { id: number; outcome: "already_confirmed" }
  | { id: number; outcome: "overdue"; scheduledAt: string }
  | { id: number; outcome: "not_found" };

export type BulkReconfirmResult =
  | { ok: true; results: BulkReconfirmOutcome[] }
  | { ok: false; reason: "cross_tenant" }
  | { ok: false; reason: "partial_failure"; results: BulkReconfirmOutcome[] };

// Round 4 corrective audit (2026-08-26): bulk reconfirm is now strictly
// all-or-nothing, reversing the original Round 4 pass's "honestly
// partial" design. Every id is first verified to belong to the caller's
// tenant (unchanged -- the whole batch is rejected outright if even one
// id doesn't, `{ ok: false, reason: "cross_tenant" }`). Every row is then
// locked (FOR UPDATE OF sp) and evaluated WITHOUT writing anything yet;
// if even one row in the batch is overdue or not found, the ENTIRE
// transaction is rolled back and this returns `{ ok: false, reason:
// "partial_failure", results }` -- results still describes what WOULD
// have happened to each id (so the UI can tell the Owner exactly which
// items need to be deselected or resolved individually first), but
// nothing in that array was actually written; no row's consent changed.
// Only when every id in the batch is either already-confirmed or cleanly
// confirmable does this proceed to grant consent for each one and commit
// -- `{ ok: true, results }`, where results now describes what actually
// happened.
export async function bulkReconfirmLegacySchedules(
  tenantId: number,
  scheduledPostIds: number[],
  actorUserId: number,
  timezone: string,
): Promise<BulkReconfirmResult> {
  if (scheduledPostIds.length === 0) {
    return { ok: true, results: [] };
  }

  const trimmedTimezone = timezone.trim();

  if (!trimmedTimezone) {
    throw new Error("bulkReconfirmLegacySchedules requires a non-empty timezone");
  }

  const uniqueIds = [...new Set(scheduledPostIds)];

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const ownershipCheck = await client.query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id FROM studio_scheduled_posts WHERE id = ANY($1::bigint[]);`,
      [uniqueIds],
    );

    const tenantByFoundId = new Map(
      ownershipCheck.rows.map((row) => [Number(row.id), Number(row.tenant_id)]),
    );

    for (const id of uniqueIds) {
      const rowTenantId = tenantByFoundId.get(id);

      if (rowTenantId !== undefined && rowTenantId !== tenantId) {
        // At least one id belongs to a DIFFERENT tenant -- reject the
        // entire batch outright rather than silently filtering it out.
        // (An id that simply doesn't exist at all is not a security
        // boundary violation -- that's handled per-item as "not_found"
        // below, not a batch-wide rejection.)
        await client.query("ROLLBACK");
        return { ok: false, reason: "cross_tenant" };
      }
    }

    const results: BulkReconfirmOutcome[] = [];
    const toGrant: LegacyRowForReconfirm[] = [];
    let allEligible = true;

    for (const id of uniqueIds) {
      const rowResult = await client.query<LegacyRowForReconfirm>(
        `
          SELECT sp.id, sp.social_account_id, sp.studio_asset_id, sp.caption,
                 sp.scheduled_at, sp.auto_publish_authorized_at,
                 sa.platform, sa.tenant_id AS account_tenant_id
          FROM studio_scheduled_posts sp
          JOIN social_accounts sa ON sa.id = sp.social_account_id
          WHERE sp.tenant_id = $1 AND sp.id = $2
          FOR UPDATE OF sp;
        `,
        [tenantId, id],
      );

      const row = rowResult.rows[0];

      if (!row || Number(row.account_tenant_id) !== tenantId) {
        results.push({ id, outcome: "not_found" });
        allEligible = false;
        continue;
      }

      if (isPastOverdueThreshold(row.scheduled_at)) {
        results.push({ id, outcome: "overdue", scheduledAt: row.scheduled_at });
        allEligible = false;
        continue;
      }

      if (row.auto_publish_authorized_at !== null) {
        results.push({ id, outcome: "already_confirmed" });
        continue;
      }

      results.push({ id, outcome: "confirmed" });
      toGrant.push(row);
    }

    if (!allEligible) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "partial_failure", results };
    }

    for (const row of toGrant) {
      await grantAutoPublishConsent(client, {
        scheduledPostId: Number(row.id),
        tenantId,
        actorUserId,
        socialAccountId: Number(row.social_account_id),
        studioAssetId: Number(row.studio_asset_id),
        caption: row.caption,
        platform: row.platform,
        scheduledAt: row.scheduled_at,
        timezone: trimmedTimezone,
        isLegacy: true,
      });
    }

    await client.query("COMMIT");

    return { ok: true, results };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// =====================================================================
// Agenda CMO auto-publish worker, Round 5 (2026-08-27): Status & Manual
// Recovery UX. Full job-detail read -- content/schedule (this row),
// per-channel breakdown (publishing_jobs via post_group_id), and audit
// history (scheduled_post_events). Client-safe by construction: the
// per-channel SELECT never touches access_token_ciphertext/
// access_token_iv, and every event's `detail` is already secret-free at
// the writer (see every INSERT site across this codebase this session) --
// this function does not need to redact anything itself, only avoid
// selecting a secret column in the first place.
// =====================================================================

type PublishingJobRow = {
  id: string;
  social_account_id: string;
  page_id: string;
  page_name: string;
  platform: "facebook" | "instagram";
  status: ScheduledPostJobDetail["status"];
  attempt_count: number;
  retry_disposition: ScheduledPostJobDetail["retryDisposition"];
  next_retry_at: string | null;
  error_message: string | null;
  posted_at: string | null;
  facebook_post_id: string | null;
};

function mapJobRow(row: PublishingJobRow): ScheduledPostJobDetail {
  return {
    id: Number(row.id),
    socialAccountId: Number(row.social_account_id),
    pageId: row.page_id,
    pageName: row.page_name,
    platform: row.platform,
    status: row.status,
    attemptCount: row.attempt_count,
    retryDisposition: row.retry_disposition,
    nextRetryAt: row.next_retry_at,
    errorMessage: row.error_message,
    postedAt: row.posted_at,
    externalPostId: row.facebook_post_id,
  };
}

export async function getScheduledPostDetail(
  tenantId: number,
  scheduledPostId: number,
): Promise<ScheduledPostDetail | null> {
  const postResult = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.tenant_id = $1 AND sp.id = $2;`,
    [tenantId, scheduledPostId],
  );

  const postRow = postResult.rows[0];

  if (!postRow) {
    return null;
  }

  const jobsResult = await db.query<PublishingJobRow>(
    `
      SELECT pj.id, pj.social_account_id, sa.page_id, sa.page_name, sa.platform, pj.status,
             pj.attempt_count, pj.retry_disposition, pj.next_retry_at, pj.error_message,
             pj.posted_at, pj.facebook_post_id
      FROM publishing_jobs pj
      JOIN social_accounts sa ON sa.id = pj.social_account_id
      WHERE pj.tenant_id = $1
        AND pj.post_group_id = (SELECT post_group_id FROM studio_scheduled_posts WHERE id = $2)
      ORDER BY pj.id ASC;
    `,
    [tenantId, scheduledPostId],
  );

  const eventsResult = await db.query<{
    id: string;
    event_type: string;
    detail: Record<string, unknown> | null;
    created_at: string;
  }>(
    `
      SELECT id, event_type, detail, created_at
      FROM scheduled_post_events
      WHERE tenant_id = $1 AND scheduled_post_id = $2
      ORDER BY id DESC;
    `,
    [tenantId, scheduledPostId],
  );

  const events: ScheduledPostEventDetail[] = eventsResult.rows.map((row) => ({
    id: Number(row.id),
    eventType: row.event_type,
    detail: row.detail ?? {},
    createdAt: row.created_at,
  }));

  return {
    ...mapScheduledPost(postRow),
    jobs: jobsResult.rows.map(mapJobRow),
    events,
  };
}
