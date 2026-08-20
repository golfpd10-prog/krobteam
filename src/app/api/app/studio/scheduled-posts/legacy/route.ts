import { NextRequest, NextResponse } from "next/server";

import { listLegacyScheduledPosts } from "@/lib/studio-schedule";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Agenda CMO auto-publish worker, Round 4 (2026-08-25): every schedule
// the caller's tenant owns that has never had auto-publish consent
// granted -- see listLegacyScheduledPosts's own comment for why "legacy"
// is defined purely by the absence of consent, not a creation-date
// cutoff. Feeds the legacy-review screen.
export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");
  const parsedTenantId =
    tenantIdParam !== null && /^\d+$/.test(tenantIdParam)
      ? Number(tenantIdParam)
      : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(parsedTenantId);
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

  const posts = await listLegacyScheduledPosts(tenantId);

  return NextResponse.json({ posts });
}
