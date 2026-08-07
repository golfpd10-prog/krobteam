// Department-access gating by tenants.plan -- see
// database/migrations/20260803_add_plan_to_tenants.sql and
// credits-packages-mockup.jsx's PACKAGES for the source of this mapping.
// Enforced in src/proxy.ts; this file is the single source of truth for
// both the middleware check and anything else that needs the same mapping
// (e.g. UpgradeRequiredModal's department labels).

export type TenantPlan = "starter" | "growth" | "business";

export type GatedDepartment = "marketing" | "marketplace";

const PLAN_DEPARTMENTS: Record<TenantPlan, GatedDepartment[]> = {
  starter: [],
  growth: ["marketing"],
  business: ["marketing", "marketplace"],
};

export const DEPARTMENT_LABEL: Record<GatedDepartment, string> = {
  marketing: "Marketing",
  marketplace: "Marketplace",
};

function normalizePlan(plan: string): TenantPlan {
  return plan === "growth" || plan === "business" ? plan : "starter";
}

export function planIncludesDepartment(
  plan: string,
  department: GatedDepartment,
): boolean {
  return PLAN_DEPARTMENTS[normalizePlan(plan)].includes(department);
}

// null means the path isn't gated at all -- KrobStudio (/app/studio) is
// deliberately not in this list, every plan (including starter) includes
// it per the mockup's own PACKAGES.depts.
//
// Marketing (2026-08-08, Owner decision): no longer a hard wall at the
// route level. /app/marketing itself and its read-only overview API
// (/api/app/marketing/overview, real follower/post-stat data) are open to
// every plan -- MarketingView.tsx does its own client-side gating per tab
// instead (Overview is free for Starter, Strategy/Calendar show the
// mockup's Growth-teaser card in place of their real content). campaigns/
// calendar stay hard-gated here as defense in depth: even if the client
// gate were bypassed, those two API routes still reject a Starter tenant
// directly, same as before.
export function gatedDepartmentForPath(
  pathname: string,
): GatedDepartment | null {
  if (
    pathname.startsWith("/api/app/marketing/campaigns") ||
    pathname.startsWith("/api/app/marketing/calendar")
  ) {
    return "marketing";
  }

  if (
    pathname.startsWith("/app/marketing") ||
    pathname.startsWith("/api/app/marketing")
  ) {
    return null;
  }

  if (
    pathname.startsWith("/app/marketplace") ||
    pathname.startsWith("/api/app/marketplace")
  ) {
    return "marketplace";
  }

  return null;
}
