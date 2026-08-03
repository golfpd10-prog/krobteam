import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { getTeamDepartmentStatuses } from "@/lib/team-departments-server";

export const dynamic = "force-dynamic";

// Backs the new department-level dashboard's live busy indicator, same
// polling pattern as /api/app/employee-statuses (which this supersedes for
// dashboard purposes -- that route is left in place since
// LiveGoblinCompanyBuilding still calls it until the old 5-floor dashboard
// is actually removed from src/app/app/page.tsx).
export async function GET() {
  try {
    const { tenantId } = await resolveAuthorizedTenantId(null);

    const planResult = await db.query<{ plan: string }>(
      `SELECT plan FROM tenants WHERE id = $1;`,
      [tenantId],
    );
    const plan = planResult.rows[0]?.plan ?? "starter";

    const departments = await getTeamDepartmentStatuses(tenantId, plan);

    return NextResponse.json({ departments });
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
