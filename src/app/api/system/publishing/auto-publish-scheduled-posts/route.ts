import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { runAutoPublishWorker } from "@/lib/agenda-cmo-worker";
import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Agenda CMO auto-publish worker, Round 2 -- crontab-driven (not wired
// into the real crontab yet, per this round's explicit scope), same
// pattern as every other /api/system/* route: a shared-secret header
// checked by isAuthorizedCronRequest(), and this path MUST be added to
// proxy.ts's isPublicPath() allowlist (done in this same commit) or the
// session-auth gate 401s the request before this check ever runs -- the
// exact bug class that has bitten three prior routes in this codebase.
//
// Deliberately does NOT accept a tenantId param: this sweep is
// cross-tenant by design (matches retryFailedMarketingWorkflows and
// checkTokenExpiry, the two closest precedents), and there is no
// legitimate reason for an external caller to ask this route to select
// a specific tenant's schedules out of the sweep.
export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // One id per HTTP invocation (not per claimed row) -- recorded as
  // claimed_by / in audit-event detail so a stuck claim or a
  // multi-worker race can be traced back to which invocation did it.
  const workerId = randomUUID();

  const result = await runAutoPublishWorker({
    workerId,
    appBaseUrl: getAppUrl(request),
  });

  // Response is deliberately minimal: mode, counts, and only the id/
  // tenantId/outcome of each affected (or, for dry_run, would-be-
  // affected) schedule -- never caption, media_url, access tokens, or
  // any other customer content. The per-channel classification/error
  // detail lives in scheduled_post_events (internal audit trail only),
  // never in this HTTP response.
  return NextResponse.json({
    mode: result.mode,
    message: result.message,
    blockedCount: result.blocked.length,
    blocked: result.blocked,
    recoveredCount: result.recovered.length,
    recovered: result.recovered,
    recoveredJobClaimsCount: result.recoveredJobClaimsCount,
    resumedPublishingCount: result.resumedPublishingCount,
    retriedCount: result.retriedCount,
    claimedCount: result.claimed.length,
    claimed: result.claimed,
    executedCount: result.executed.length,
    executed: result.executed,
    wouldClaimCount: result.wouldClaim.length,
    wouldClaim: result.wouldClaim,
    wouldBlockOverdueCount: result.wouldBlockOverdue.length,
    wouldBlockOverdue: result.wouldBlockOverdue,
    blockedByConsentCount: result.blockedByConsent.length,
    blockedByConsent: result.blockedByConsent,
    blockedByPlanCount: result.blockedByPlan.length,
    blockedByPlan: result.blockedByPlan,
    blockedByConnectionCount: result.blockedByConnection.length,
    blockedByConnection: result.blockedByConnection,
    retryEligibleCount: result.retryEligible.length,
    retryEligible: result.retryEligible,
    needsReviewCount: result.needsReview.length,
    needsReview: result.needsReview,
    workerId,
    checkedAt: new Date().toISOString(),
  });
}
