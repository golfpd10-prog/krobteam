import { NextResponse } from "next/server";

import { getOwnerEmployeeStatuses } from "@/lib/owner-dashboard";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

// Backs LiveGoblinCompanyBuilding's polling -- the dashboard Server
// Component only computes busy/idle once per page load, but Marketing
// Workflow generation triggered from Mali chat runs synchronously inside
// that one chat request, so the "running" step is frequently over again
// before any full page navigation would ever observe it. This lets the
// client re-check real status every few seconds instead.
export async function GET() {
  try {
    const { tenantId } = await resolveAuthorizedTenantId(null);
    const statuses = await getOwnerEmployeeStatuses(tenantId);

    return NextResponse.json({ statuses });
  } catch (error) {
    if (error instanceof TenantScopeError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }

    throw error;
  }
}
