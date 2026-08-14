import { NextRequest, NextResponse } from "next/server";

import {
  executeLazadaProductImportPlan,
  planLazadaProductImport,
} from "@/lib/lazada-product-import";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type ImportBody = {
  tenantId?: unknown;
  shopId?: unknown;
  dryRun?: unknown;
};

// Manual-trigger only for now (2026-08-13) -- Owner-session-authorized,
// same pattern as every other /api/app/commerce/lazada/* route, not a
// CRON_SECRET route like sync-lazada-orders. No UI button wired to this
// yet; called directly (curl, with an Owner session cookie) until the
// first real import is reviewed and automatic re-sync is decided on.
//
// dryRun defaults to true -- an accidental call with a missing/malformed
// `dryRun` field must never fall through to a real write against a
// tenant's live product catalog. Only an explicit `dryRun: false`
// executes anything.
export async function POST(request: NextRequest) {
  let body: ImportBody;

  try {
    body = (await request.json()) as ImportBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const requestedTenantId =
    typeof body.tenantId === "number" ? body.tenantId : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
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

  const shopId = typeof body.shopId === "number" ? body.shopId : null;

  if (!shopId) {
    return NextResponse.json(
      { error: "กรุณาระบุ shopId" },
      { status: 400 },
    );
  }

  const dryRun = body.dryRun !== false;

  try {
    const plan = await planLazadaProductImport(tenantId, shopId);

    if (dryRun) {
      return NextResponse.json({ dryRun: true, plan });
    }

    const result = await executeLazadaProductImportPlan(plan);

    return NextResponse.json({ dryRun: false, plan, result });
  } catch (error) {
    console.error("import-products: failed", error);

    const message = error instanceof Error ? error.message : String(error);

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
