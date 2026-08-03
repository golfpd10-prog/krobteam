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
  const jobsResult = await db.query<JobRow>(
    `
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
        publishing_jobs.created_at
      FROM publishing_jobs
      JOIN social_accounts
        ON social_accounts.id = publishing_jobs.social_account_id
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
    })),
  });
}
