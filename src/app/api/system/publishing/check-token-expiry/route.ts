import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";

export const dynamic = "force-dynamic";

const EXPIRING_SOON_WINDOW_DAYS = 14;

export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 },
    );
  }

  // Order matters: a row already past expires_at should end up
  // 'inactive', not get relabeled 'expiring_soon' by the first query and
  // then corrected by the second -- inactive first makes the second
  // query's `status = 'active'` guard the only thing that matters, and
  // makes the two queries commute regardless of run order anyway.
  const inactiveResult = await db.query(
    `
      UPDATE social_accounts
      SET status = 'inactive'
      WHERE status IN ('active', 'expiring_soon')
        AND expires_at IS NOT NULL
        AND expires_at <= NOW()
      RETURNING id;
    `,
  );

  const expiringSoonResult = await db.query(
    `
      UPDATE social_accounts
      SET status = 'expiring_soon'
      WHERE status = 'active'
        AND expires_at IS NOT NULL
        AND expires_at > NOW()
        AND expires_at < NOW() + ($1 || ' days')::interval
      RETURNING id;
    `,
    [EXPIRING_SOON_WINDOW_DAYS],
  );

  return NextResponse.json({
    markedInactive: inactiveResult.rowCount ?? 0,
    markedExpiringSoon: expiringSoonResult.rowCount ?? 0,
    checkedAt: new Date().toISOString(),
  });
}
