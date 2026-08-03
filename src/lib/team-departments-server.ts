import { getOwnerEmployeeStatuses } from "@/lib/owner-dashboard";
import {
  DEPARTMENT_LABEL,
  type GatedDepartment,
  planIncludesDepartment,
} from "@/lib/plan-access";
import {
  TEAM_DEPARTMENTS,
  type TeamDepartmentStatus,
} from "@/lib/team-departments";

// Server-only half of team-departments.ts -- split out because this pulls
// in db.ts (pg), which cannot be part of DepartmentTeamList.tsx's client
// bundle. Only import this from Server Components / API routes.

function requiredPlanLabel(department: GatedDepartment): string {
  return planIncludesDepartment("growth", department) ? "Growth" : "Business";
}

/**
 * Pure given (tenantId, plan) -- plan is passed in rather than fetched here
 * so this stays composable with whatever already-fetched plan value a
 * caller has (proxy.ts and /api/app/studio/credits both already run their
 * own `SELECT plan FROM tenants` inline; this deliberately doesn't
 * introduce a third copy of that query).
 */
export async function getTeamDepartmentStatuses(
  tenantId: number,
  plan: string,
): Promise<TeamDepartmentStatus[]> {
  const employeeStatuses = await getOwnerEmployeeStatuses(tenantId);
  const marketingBusy = Object.values(employeeStatuses).some(Boolean);

  return TEAM_DEPARTMENTS.map((department) => {
    const unlocked =
      department.gatedDepartment === null
        ? true
        : planIncludesDepartment(plan, department.gatedDepartment);

    return {
      ...department,
      unlocked,
      busy: department.id === "marketing" ? marketingBusy : false,
      lockedReason:
        unlocked || department.gatedDepartment === null
          ? null
          : `ต้องมีแพ็คเกจ ${requiredPlanLabel(department.gatedDepartment)} ขึ้นไป (${DEPARTMENT_LABEL[department.gatedDepartment]})`,
    };
  });
}
