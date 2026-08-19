import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  FacebookGraphError,
  fetchPageEngagementStats,
} from "@/lib/facebook-graph";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { decryptToken } from "@/lib/token-encryption";

export const dynamic = "force-dynamic";

type SocialAccountRow = {
  id: string;
  page_id: string;
  page_name: string;
  platform: string;
  access_token_ciphertext: string;
  access_token_iv: string;
};

type JobStatsRow = {
  total: string;
  posted: string;
  failed: string;
  pending: string;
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

  const accountsResult = await db.query<SocialAccountRow>(
    `
      SELECT id, page_id, page_name, platform,
             access_token_ciphertext, access_token_iv
      FROM social_accounts
      WHERE tenant_id = $1
      ORDER BY connected_at DESC;
    `,
    [tenantId],
  );

  const accounts = await Promise.all(
    accountsResult.rows.map(async (row) => {
      let fanCount: number | null = null;
      let followersCount: number | null = null;

      try {
        const pageAccessToken = decryptToken(
          row.access_token_ciphertext,
          row.access_token_iv,
        );
        const stats = await fetchPageEngagementStats(
          row.page_id,
          pageAccessToken,
        );
        fanCount = stats.fanCount;
        followersCount = stats.followersCount;
      } catch (error) {
        // Expired/revoked token etc. -- this account's card just shows no
        // follower count rather than failing the whole overview response.
        console.error(
          `Failed to fetch engagement stats for social_account ${row.id}:`,
          error instanceof FacebookGraphError ? error.message : error,
        );
      }

      return {
        id: Number(row.id),
        pageName: row.page_name,
        platform: row.platform,
        fanCount,
        followersCount,
      };
    }),
  );

  // 2026-08-20 corrective audit: 'retrying' (added for the retry
  // endpoint's atomic-claim guard) is folded into `pending` here rather
  // than given its own bucket -- `pending` was never rendered by
  // MarketingOverviewTab.tsx to begin with (only total/posted/failed/
  // successRate are shown), and both statuses mean the same thing from
  // this dashboard's point of view: "not yet resolved to posted or
  // failed." Before this fix, 'retrying' counted toward the unfiltered
  // `total` but matched none of the three FILTER branches, so
  // posted+failed+pending < total and successRate (posted/total) was
  // silently deflated for as long as any job was mid-retry.
  const jobStatsResult = await db.query<JobStatsRow>(
    `
      SELECT
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE status = 'posted')::text AS posted,
        COUNT(*) FILTER (WHERE status = 'failed')::text AS failed,
        COUNT(*) FILTER (WHERE status IN ('pending', 'retrying'))::text AS pending
      FROM publishing_jobs
      WHERE tenant_id = $1;
    `,
    [tenantId],
  );

  const jobStats = jobStatsResult.rows[0];
  const total = Number(jobStats?.total ?? "0");
  const posted = Number(jobStats?.posted ?? "0");

  return NextResponse.json({
    accounts,
    jobStats: {
      total,
      posted,
      failed: Number(jobStats?.failed ?? "0"),
      pending: Number(jobStats?.pending ?? "0"),
      successRate: total > 0 ? posted / total : null,
    },
    // No Graph API /insights integration exists yet (pages_read_engagement
    // is only used for the fan_count/followers_count snapshot above) --
    // these stay false rather than showing fabricated numbers. See
    // OverviewTab.tsx for the empty-state copy.
    engagementHistoryAvailable: false,
    topPostAvailable: false,
  });
}
