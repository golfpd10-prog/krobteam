import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type AccountRow = {
  id: string;
  page_name: string;
  platform: string;
};

type JobRow = {
  id: string;
  social_account_id: string;
  page_name: string;
  platform: string;
  caption: string | null;
  media_type: string;
  status: string;
  facebook_post_id: string | null;
  posted_at: string | null;
  created_at: string;
  post_group_id: string | null;
  group_status: string | null;
};

function parsePositiveInteger(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");
  const accountIdParam = parsePositiveInteger(
    request.nextUrl.searchParams.get("accountId"),
  );

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(
      tenantIdParam === null ? null : parsePositiveInteger(tenantIdParam),
    );
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  const accountsResult = await db.query<AccountRow>(
    `
      SELECT id, page_name, platform
      FROM social_accounts
      WHERE tenant_id = $1
      ORDER BY connected_at DESC;
    `,
    [tenantId],
  );

  // History only -- publishing_jobs has no scheduled_at/future-date field,
  // so this is "what was posted", not a forward-looking editorial
  // calendar. COALESCE(posted_at, created_at) so a still-pending/failed
  // job (posted_at NULL) still lands on the day it was attempted, instead
  // of disappearing from the calendar entirely.
  //
  // 2026-08-20 audit pass, decision #1 (Option A): group_status is
  // computed live from publishing_jobs at read time via the group_status
  // CTE below -- post_groups itself has no stored status column, so a
  // retry's effect is instantly correct here with nothing to keep in
  // sync. One batched query (not N+1): every group's aggregate is
  // computed once via GROUP BY, then LEFT JOIN'd onto the per-job rows
  // this endpoint already returns -- ungrouped legacy jobs (post_group_id
  // IS NULL, from before post_groups existed) simply get group_status
  // NULL and the client falls back to that single job's own `status`.
  // Precedence (confirmed with the Owner, not guessed): all failed ->
  // 'failed'; all posted -> 'published'; any 'retrying' -> 'publishing';
  // else any 'pending' -> 'queued'; else (a real posted+failed mix, none
  // pending/retrying) -> 'partially_failed'.
  const jobsResult = await db.query<JobRow>(
    `
      WITH group_status AS (
        SELECT
          post_group_id,
          CASE
            WHEN COUNT(*) FILTER (WHERE status = 'failed') = COUNT(*) THEN 'failed'
            WHEN COUNT(*) FILTER (WHERE status = 'posted') = COUNT(*) THEN 'published'
            WHEN COUNT(*) FILTER (WHERE status = 'retrying') > 0 THEN 'publishing'
            WHEN COUNT(*) FILTER (WHERE status = 'pending') > 0 THEN 'queued'
            ELSE 'partially_failed'
          END AS group_status
        FROM publishing_jobs
        WHERE post_group_id IS NOT NULL
        GROUP BY post_group_id
      )
      SELECT
        publishing_jobs.id,
        publishing_jobs.social_account_id,
        social_accounts.page_name,
        social_accounts.platform,
        publishing_jobs.caption,
        publishing_jobs.media_type,
        publishing_jobs.status,
        publishing_jobs.facebook_post_id,
        publishing_jobs.posted_at,
        publishing_jobs.created_at,
        publishing_jobs.post_group_id,
        group_status.group_status
      FROM publishing_jobs
      JOIN social_accounts
        ON social_accounts.id = publishing_jobs.social_account_id
      LEFT JOIN group_status
        ON group_status.post_group_id = publishing_jobs.post_group_id
      WHERE publishing_jobs.tenant_id = $1
        AND ($2::bigint IS NULL OR publishing_jobs.social_account_id = $2)
      ORDER BY COALESCE(publishing_jobs.posted_at, publishing_jobs.created_at) DESC
      LIMIT 500;
    `,
    [tenantId, accountIdParam],
  );

  return NextResponse.json({
    accounts: accountsResult.rows.map((row) => ({
      id: Number(row.id),
      pageName: row.page_name,
      platform: row.platform,
    })),
    posts: jobsResult.rows.map((row) => ({
      id: Number(row.id),
      socialAccountId: Number(row.social_account_id),
      pageName: row.page_name,
      platform: row.platform,
      caption: row.caption,
      mediaType: row.media_type,
      status: row.status,
      facebookPostId: row.facebook_post_id,
      // Calendar day this card is shown under -- see COALESCE above.
      dateForCalendar: row.posted_at ?? row.created_at,
      // Null for jobs created before post_groups existed, or (in theory)
      // a job whose group was hard-deleted -- client groups those as a
      // singleton of one. groupStatus is null exactly when postGroupId
      // is null (see the group_status CTE's WHERE clause above).
      postGroupId: row.post_group_id === null ? null : Number(row.post_group_id),
      groupStatus: row.group_status,
    })),
  });
}
