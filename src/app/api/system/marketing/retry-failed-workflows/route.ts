import { NextRequest, NextResponse } from "next/server";

import { retryFailedMarketingWorkflows } from "@/lib/marketing-workflow-retry";
import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Crontab-driven sweep (see scripts/retry-failed-workflows-cron.sh and its
// crontab entry) -- same auth pattern as check-token-expiry, despite the
// helper living under a "publishing" filename (it's a generic shared-secret
// check, not publishing-specific). Runs across every tenant at once.
export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const summary = await retryFailedMarketingWorkflows();

  return NextResponse.json({
    ...summary,
    checkedAt: new Date().toISOString(),
  });
}
