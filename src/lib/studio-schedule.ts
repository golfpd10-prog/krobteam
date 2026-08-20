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
  ScheduledPostReviewStatus,
} from "@/lib/studio-schedule-types";

// Server-only (imports db.ts/pg) -- never import this from a "use client"
// component, same convention as commerce.ts/owner-customers.ts. UI reaches
// this exclusively through /api/app/studio/scheduled-posts routes.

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
  };
}

const SCHEDULED_POST_SELECT = `
  SELECT
    sp.id, sp.tenant_id, sp.social_account_id, sa.page_name,
    sa.platform, sa.status AS account_status,
    sp.studio_asset_id, asset.file_url,
    sp.studio_product_id, sprod.name AS product_name,
    sp.caption, sp.scheduled_at, sp.created_at, sp.review_status,
    sp.auto_publish_authorized_at, sp.legacy_reconfirmed_at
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
export async function createScheduledPost(
  tenantId: number,
  input: CreateScheduledPostInput,
): Promise<ScheduledPost> {
  try {
    const result = await db.query<{ id: string }>(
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

    const newScheduledPostId = Number(result.rows[0].id);

    await grantAutoPublishConsent(db, {
      scheduledPostId: newScheduledPostId,
      tenantId,
      actorUserId: input.actorUserId,
      socialAccountId: input.socialAccountId,
      scheduledAt: input.scheduledAt,
      isLegacy: false,
    });

    const created = await db.query<ScheduledPostRow>(
      `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
      [newScheduledPostId],
    );

    return mapScheduledPost(created.rows[0]);
  } catch (error) {
    if (
      !input.idempotencyKey ||
      !isUniqueViolationOn(
        error,
        "studio_scheduled_posts_tenant_account_idempotency_key_unique",
      )
    ) {
      throw error;
    }

    const existing = await db.query<{ id: string; payload_hash: string | null }>(
      `
        SELECT id, payload_hash FROM studio_scheduled_posts
        WHERE tenant_id = $1 AND social_account_id = $2 AND idempotency_key = $3;
      `,
      [tenantId, input.socialAccountId, input.idempotencyKey],
    );

    const existingRow = existing.rows[0];

    if (!existingRow || existingRow.payload_hash !== input.payloadHash) {
      throw new IdempotencyConflictError(input.idempotencyKey);
    }

    const replayed = await db.query<ScheduledPostRow>(
      `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
      [existingRow.id],
    );

    return mapScheduledPost(replayed.rows[0]);
  }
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
// Round 4 (2026-08-25): a significant caption change revokes any existing
// consent (isSignificantCaptionChange -- trimmed exact-string inequality,
// a deterministic rule chosen because none existed). A time-only edit
// preserves consent -- the Owner is still authorizing the same content to
// the same channel, just at a different moment; revoking it on every
// reschedule would make "เปลี่ยนเวลา" indistinguishable from "ยกเลิกแล้วเริ่ม
// ใหม่" and defeat its own purpose in the legacy-review flow (§4).
export async function updateScheduledPost(
  tenantId: number,
  scheduledPostId: number,
  input: UpdateScheduledPostInput,
): Promise<ScheduledPost | null> {
  const before = await db.query<{ caption: string | null; auto_publish_authorized_at: string | null }>(
    `SELECT caption, auto_publish_authorized_at FROM studio_scheduled_posts WHERE tenant_id = $1 AND id = $2;`,
    [tenantId, scheduledPostId],
  );

  if (!before.rows[0]) {
    return null;
  }

  const captionChangedSignificantly = isSignificantCaptionChange(
    before.rows[0].caption,
    input.caption,
  );
  const hadConsent = before.rows[0].auto_publish_authorized_at !== null;

  const result = await db.query<{ id: string }>(
    `
      UPDATE studio_scheduled_posts
      SET scheduled_at = $3, caption = $4
      WHERE tenant_id = $1 AND id = $2
      RETURNING id;
    `,
    [tenantId, scheduledPostId, input.scheduledAt, input.caption],
  );

  if (result.rowCount === 0) {
    return null;
  }

  if (captionChangedSignificantly && hadConsent) {
    await revokeAutoPublishConsent(db, {
      scheduledPostId,
      tenantId,
      actorUserId: input.actorUserId,
      reason: "caption_changed",
    });
  }

  const updated = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
    [result.rows[0].id],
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

// Single-item legacy reconfirmation, optionally combined with a
// reschedule (the "เปลี่ยนเวลา" action IS this same call with a new
// scheduledAt -- both are consent-granting actions from the Owner's
// point of view, so one endpoint covers both rather than requiring two
// round-trips). The overdue check applies to whichever time is EFFECTIVE
// after this call (the new one if provided, else the existing one) --
// a reschedule that itself lands within the next 15 minutes is still
// rejected, same as any other overdue row would be.
//
// Idempotent (Round 4's own requirement): if the row already has
// auto_publish_authorized_at set, this returns "already_confirmed"
// without granting consent again or logging a duplicate event -- a
// double-click or a retried request after an ambiguous network failure
// can never produce two consent_granted events for the same decision.
// A provided scheduledAt is still applied even when already confirmed
// (a real state change, not a duplicate of the consent decision itself).
export async function reconfirmLegacySchedule(
  tenantId: number,
  scheduledPostId: number,
  params: { actorUserId: number; newScheduledAt?: string },
): Promise<LegacyReconfirmResult> {
  const existing = await db.query<{
    id: string;
    social_account_id: string;
    scheduled_at: string;
    auto_publish_authorized_at: string | null;
  }>(
    `
      SELECT id, social_account_id, scheduled_at, auto_publish_authorized_at
      FROM studio_scheduled_posts
      WHERE tenant_id = $1 AND id = $2;
    `,
    [tenantId, scheduledPostId],
  );

  const row = existing.rows[0];

  if (!row) {
    return { outcome: "not_found" };
  }

  if (params.newScheduledAt) {
    await db.query(
      `UPDATE studio_scheduled_posts SET scheduled_at = $3 WHERE tenant_id = $1 AND id = $2;`,
      [tenantId, scheduledPostId, params.newScheduledAt],
    );
  }

  const effectiveScheduledAt = params.newScheduledAt ?? row.scheduled_at;

  if (isPastOverdueThreshold(effectiveScheduledAt)) {
    return { outcome: "overdue", scheduledAt: effectiveScheduledAt };
  }

  const alreadyConfirmed = row.auto_publish_authorized_at !== null;

  if (!alreadyConfirmed) {
    await grantAutoPublishConsent(db, {
      scheduledPostId,
      tenantId,
      actorUserId: params.actorUserId,
      socialAccountId: Number(row.social_account_id),
      scheduledAt: effectiveScheduledAt,
      isLegacy: true,
    });
  }

  const updated = await db.query<ScheduledPostRow>(
    `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
    [scheduledPostId],
  );

  return {
    outcome: alreadyConfirmed ? "already_confirmed" : "confirmed",
    post: mapScheduledPost(updated.rows[0]),
  };
}

export type BulkReconfirmOutcome =
  | { id: number; outcome: "confirmed" }
  | { id: number; outcome: "already_confirmed" }
  | { id: number; outcome: "overdue"; scheduledAt: string }
  | { id: number; outcome: "not_found" };

export type BulkReconfirmResult =
  | { ok: true; results: BulkReconfirmOutcome[] }
  | { ok: false; reason: "cross_tenant" };

// Bulk legacy reconfirmation -- atomic in the sense that matters for
// security (every id is verified to belong to the caller's tenant BEFORE
// anything is written; the whole batch is rejected if even one id
// doesn't, per this round's explicit "bulk operation containing another
// tenant's item must be rejected" requirement), and honestly partial in
// the sense that matters for usability (an individually-overdue item
// within an otherwise-valid same-tenant batch is skipped and reported,
// not silently dropped or allowed to corrupt the rest of the batch).
// Runs inside one transaction so a crash partway through leaves no row
// half-updated -- either every eligible id in the batch got its consent
// granted, or none did.
export async function bulkReconfirmLegacySchedules(
  tenantId: number,
  scheduledPostIds: number[],
  actorUserId: number,
): Promise<BulkReconfirmResult> {
  if (scheduledPostIds.length === 0) {
    return { ok: true, results: [] };
  }

  const uniqueIds = [...new Set(scheduledPostIds)];

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const ownershipCheck = await client.query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id FROM studio_scheduled_posts WHERE id = ANY($1::bigint[]);`,
      [uniqueIds],
    );

    const foundByIdCrossTenant = new Map(
      ownershipCheck.rows.map((row) => [Number(row.id), Number(row.tenant_id)]),
    );

    for (const id of uniqueIds) {
      const rowTenantId = foundByIdCrossTenant.get(id);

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

    for (const id of uniqueIds) {
      const rowResult = await client.query<{
        id: string;
        social_account_id: string;
        scheduled_at: string;
        auto_publish_authorized_at: string | null;
      }>(
        `
          SELECT id, social_account_id, scheduled_at, auto_publish_authorized_at
          FROM studio_scheduled_posts
          WHERE tenant_id = $1 AND id = $2;
        `,
        [tenantId, id],
      );

      const row = rowResult.rows[0];

      if (!row) {
        results.push({ id, outcome: "not_found" });
        continue;
      }

      if (isPastOverdueThreshold(row.scheduled_at)) {
        results.push({ id, outcome: "overdue", scheduledAt: row.scheduled_at });
        continue;
      }

      if (row.auto_publish_authorized_at !== null) {
        results.push({ id, outcome: "already_confirmed" });
        continue;
      }

      await grantAutoPublishConsent(client, {
        scheduledPostId: id,
        tenantId,
        actorUserId,
        socialAccountId: Number(row.social_account_id),
        scheduledAt: row.scheduled_at,
        isLegacy: true,
      });

      results.push({ id, outcome: "confirmed" });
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
