import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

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

  const result = await runAutoPublishWorker({ workerId });

  // Response is deliberately minimal: mode, counts, and only the id/
  // tenantId of each affected schedule -- never caption, media_url,
  // access tokens, or any other customer content. Nothing this route
  // reads even includes a token column (the claim query only ever
  // touches studio_scheduled_posts's own columns), so there is nothing
  // to accidentally leak here regardless.
  return NextResponse.json({
    mode: result.mode,
    message: result.message,
    recoveredCount: result.recovered.length,
    recovered: result.recovered,
    claimedCount: result.claimed.length,
    claimed: result.claimed,
    workerId,
    checkedAt: new Date().toISOString(),
  });
}
