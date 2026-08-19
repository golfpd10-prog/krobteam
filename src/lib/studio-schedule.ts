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
  studio_asset_id: string;
  file_url: string;
  studio_product_id: string | null;
  product_name: string | null;
  caption: string | null;
  scheduled_at: string;
  created_at: string;
  review_status: ScheduledPostReviewStatus;
};

function mapScheduledPost(row: ScheduledPostRow): ScheduledPost {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    socialAccountId: Number(row.social_account_id),
    pageName: row.page_name,
    studioAssetId: Number(row.studio_asset_id),
    assetFileUrl: row.file_url,
    studioProductId:
      row.studio_product_id === null ? null : Number(row.studio_product_id),
    productName: row.product_name,
    caption: row.caption,
    scheduledAt: row.scheduled_at,
    createdAt: row.created_at,
    reviewStatus: row.review_status,
  };
}

const SCHEDULED_POST_SELECT = `
  SELECT
    sp.id, sp.tenant_id, sp.social_account_id, sa.page_name,
    sp.studio_asset_id, asset.file_url,
    sp.studio_product_id, sprod.name AS product_name,
    sp.caption, sp.scheduled_at, sp.created_at, sp.review_status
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
};

// Throws IdempotencyConflictError (never silently reuses stale content) if
// idempotencyKey collides with a prior row for this (tenant, account)
// whose payloadHash differs. On a matching replay, returns the EXISTING
// row instead of inserting a duplicate bookmark -- callers can tell which
// happened by comparing the returned id against what they expected, but
// most callers don't need to; the point is there's only ever one row.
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

    const created = await db.query<ScheduledPostRow>(
      `${SCHEDULED_POST_SELECT} WHERE sp.id = $1;`,
      [result.rows[0].id],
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
};

// Agenda CMO's "แก้ไข/เลื่อนเวลา" action -- reschedule or edit the caption of
// an existing bookmark row. Still just a bookmark: doesn't touch
// social_account_id/studio_asset_id/studio_product_id, and still doesn't
// make anything auto-publish (see this file's other comments).
export async function updateScheduledPost(
  tenantId: number,
  scheduledPostId: number,
  input: UpdateScheduledPostInput,
): Promise<ScheduledPost | null> {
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
// manually posted it for real (or decided not to).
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
