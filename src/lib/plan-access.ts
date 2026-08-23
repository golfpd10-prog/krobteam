// Department-access gating by tenants.plan -- see
// database/migrations/20260803_add_plan_to_tenants.sql. Enforced in
// src/proxy.ts; this file is the single source of truth for both the
// middleware check and anything else that needs the same mapping (e.g.
// UpgradeRequiredModal's department labels, OwnerSidebar's plan-based nav
// filter).
//
// 2026-08-23 Owner decision, superseding the original marketing/commerce
// -only version of this file (no real tenants existed yet, so this is a
// direct meaning change, not an additive one -- see this round's own
// report for the confirmed-empty tenant list): Starter now sees ONLY
// Studio + Company (+ Billing, so it can self-serve top-up/upgrade --
// Owner's explicit call, since /app/billing's slip-verification flow is
// real, not a stub) in the sidebar, and every other department is both
// hidden AND hard-gated server-side. Growth/Business are deliberately
// left as a "sees everything" placeholder below -- Owner has not yet
// defined their real split, revisit when that requirement lands.
//
// Independent of, and stacking with, tenants.enabled_modules (see
// src/lib/module-access.ts) -- neither system knows about the other, a
// tenant can be restricted by plan, by enabled_modules, by both, or by
// neither.

import { moduleForPath, MODULE_IDS, type ModuleId } from "@/lib/module-access";

export type TenantPlan = "starter" | "growth" | "business";

// Modules every plan (including Starter) can always reach, both in the
// sidebar and at the route level -- dashboard is the unconditional
// post-login redirect target (same reasoning as module-access.ts's own
// moduleForPath comment), studio is KrobStudio itself (the one product
// Starter is actually meant to use), company is the Owner's own settings
// page, and billing is the self-serve credit-topup/plan-upgrade flow --
// gating it would strand a Starter tenant with no way to ever unlock
// anything else.
const ALWAYS_AVAILABLE_MODULES: ReadonlySet<ModuleId> = new Set([
  "dashboard",
  "company",
  "studio",
  "billing",
]);

export type GatedDepartment = Exclude<
  ModuleId,
  "dashboard" | "company" | "studio" | "billing"
>;

const ALL_GATED_DEPARTMENTS: GatedDepartment[] = MODULE_IDS.filter(
  (id): id is GatedDepartment => !ALWAYS_AVAILABLE_MODULES.has(id),
);

const PLAN_DEPARTMENTS: Record<TenantPlan, GatedDepartment[]> = {
  starter: [],
  // Placeholder only -- Growth and Business are not yet differentiated
  // from each other, both simply unlock everything Starter doesn't for
  // now. TODO: replace with a real split once Owner defines one.
  growth: ALL_GATED_DEPARTMENTS,
  business: ALL_GATED_DEPARTMENTS,
};

export const DEPARTMENT_LABEL: Record<GatedDepartment, string> = {
  activity: "กิจกรรมทั้งหมด",
  customers: "ลูกค้า",
  products: "สินค้า",
  commerce: "Commerce",
  publishing: "Publishing",
  marketing: "Marketing",
  "agenda-cmo": "Agenda CMO",
};

// Every valid GatedDepartment value -- lets UpgradeRequiredModal narrow an
// arbitrary query-param string without hardcoding the member list a
// second time.
export const GATED_DEPARTMENTS: GatedDepartment[] = ALL_GATED_DEPARTMENTS;

function normalizePlan(plan: string): TenantPlan {
  return plan === "growth" || plan === "business" ? plan : "starter";
}

export function planIncludesDepartment(
  plan: string,
  department: GatedDepartment,
): boolean {
  return PLAN_DEPARTMENTS[normalizePlan(plan)].includes(department);
}

// Sidebar-only concern, distinct from planIncludesDepartment above:
// "dashboard" is always reachable as a route (ALWAYS_AVAILABLE_MODULES)
// but Starter's sidebar still shouldn't show a persistent link to it --
// Owner's explicit call, matching the literal "Starter sees only Studio +
// Company (+ Billing)" spec. Growth/Business show every nav item,
// matching the "sees everything" placeholder above.
const STARTER_SIDEBAR_MODULES: ReadonlySet<ModuleId> = new Set([
  "studio",
  "company",
  "billing",
]);

export function planShowsModuleInSidebar(
  plan: string,
  moduleId: ModuleId,
): boolean {
  if (normalizePlan(plan) === "starter") {
    return STARTER_SIDEBAR_MODULES.has(moduleId);
  }

  return true;
}

// null means the path isn't gated at all. Delegates to module-access.ts's
// own moduleForPath() (the single source of truth for path->module
// mapping, already built for tenants.enabled_modules) rather than
// re-deriving a second mapping here -- ALWAYS_AVAILABLE_MODULES above
// covers the "never gated regardless of plan" cases moduleForPath itself
// doesn't already return null for (dashboard is already null from
// moduleForPath; company/studio/billing need their own carve-out here
// since moduleForPath legitimately returns them as real, sidebar
// -filterable module ids for the enabled_modules system).
//
// /api/app/instagram/* (2026-08-23 fix) is a disclosed gap in
// moduleForPath itself -- it backs Publishing's ConnectionsManager.tsx but
// isn't nested under /api/app/publishing/*, so moduleForPath never
// matches it. Handled here as a one-off prefix check rather than changing
// moduleForPath (which enabled_modules also depends on, and whose own gap
// there is comparatively harmless -- see its own comment).
export function gatedDepartmentForPath(
  pathname: string,
): GatedDepartment | null {
  if (pathname.startsWith("/api/app/instagram")) {
    return "publishing";
  }

  const moduleId = moduleForPath(pathname);

  if (moduleId === null || ALWAYS_AVAILABLE_MODULES.has(moduleId)) {
    return null;
  }

  return moduleId as GatedDepartment;
}
