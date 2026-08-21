import { NextRequest, NextResponse } from "next/server";

import { computeMorningBriefPreview } from "@/lib/morning-brief";
import { resolveAuthorizedTenantId, TenantScopeError } from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Agenda CMO auto-publish worker, Round 7 (2026-08-30): read-only Morning
// Brief PREVIEW -- computeMorningBriefPreview only ever runs a SELECT, no
// notification/outbox row is created by calling this endpoint. There is
// no real Morning Brief dispatch in this round; this exists so the Owner
// can see what a future Morning Brief would say today.
export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");
  const parsedTenantId =
    tenantIdParam !== null && /^\d+$/.test(tenantIdParam) ? Number(tenantIdParam) : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(parsedTenantId);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json({ error: scopeError.message }, { status: scopeError.status });
    }

    throw scopeError;
  }

  const preview = await computeMorningBriefPreview(tenantId);

  return NextResponse.json(preview);
}
