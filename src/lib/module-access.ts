// Per-tenant sidebar/menu visibility -- see
// database/migrations/20260904_add_enabled_modules_to_tenants.sql and
// tenants.enabled_modules for the schema. This file is the single source
// of truth for the module id strings that column holds, same role
// plan-access.ts already plays for tenants.plan. Enforced in both
// src/components/layout/OwnerSidebar.tsx (hides the nav item) and
// src/proxy.ts (blocks the page/API directly) -- the sidebar alone is
// not a security boundary, matching plan-access.ts's own precedent.
//
// Independent of, and stacks with, plan-access.ts's plan-tier gate: a
// tenant can be restricted by enabled_modules, by plan, by both, or by
// neither. Neither system knows about the other.

export type ModuleId =
  | "dashboard"
  | "activity"
  | "customers"
  | "company"
  | "products"
  | "commerce"
  | "publishing"
  | "marketing"
  | "studio"
  | "agenda-cmo"
  | "billing";

// Order matches OwnerSidebar.tsx's navigationItems, purely for readability
// when the two files are read side by side -- has no functional meaning
// here (enabledModules is checked by membership, not by this order).
export const MODULE_IDS: ModuleId[] = [
  "dashboard",
  "activity",
  "customers",
  "company",
  "products",
  "commerce",
  "publishing",
  "marketing",
  "studio",
  "agenda-cmo",
  "billing",
];

// tenants.enabled_modules is untyped TEXT[] at the DB layer (see the
// migration's own comment on why: adding a module id must never require
// a migration) -- this narrows a raw DB value to ModuleId[], dropping
// anything that isn't a currently-known id (e.g. a typo, or a module
// retired after being granted) rather than trusting it blindly.
export function parseEnabledModules(
  raw: string[] | null,
): ModuleId[] | null {
  if (raw === null) {
    return null;
  }

  return raw.filter((value): value is ModuleId =>
    (MODULE_IDS as string[]).includes(value),
  );
}

// NULL enabledModules = unrestricted (every existing tenant today) --
// this is the ONLY place that default lives; every caller (sidebar,
// proxy) goes through this function rather than each re-deciding what
// NULL means.
export function tenantHasModule(
  enabledModules: ModuleId[] | null,
  moduleId: ModuleId,
): boolean {
  return enabledModules === null || enabledModules.includes(moduleId);
}

// Maps a request path to the module that gates it, for proxy.ts's
// server-side enforcement -- the page-level page AND its corresponding
// /api/app/* prefix, where one exists (activity and agenda-cmo have no
// dedicated /api/app/<name> prefix of their own -- see each's own comment
// below -- so only their page path is covered here; this is a disclosed
// gap, not an oversight, see this round's own report).
//
// "dashboard" (/app itself) is deliberately NEVER returned here, even
// though it's a real, sidebar-filterable ModuleId -- it's the
// unconditional post-login redirect target for every owner
// (/api/auth/login/route.ts's own redirectTo), so hard-blocking it could
// strand a restricted tenant immediately after login with no way back
// in. The sidebar can still hide its own link to /app (a tenant with
// enabled_modules not including "dashboard" simply has no persistent nav
// link to it), but the page itself always loads. Same reasoning
// plan-access.ts's own gatedDepartmentForPath comment already documents
// for its upgrade-modal redirect target ("never the blocked page
// itself").
export function moduleForPath(pathname: string): ModuleId | null {
  if (pathname === "/app") {
    return null;
  }

  if (pathname.startsWith("/app/activity")) {
    return "activity";
  }

  if (
    pathname.startsWith("/app/customers") ||
    pathname.startsWith("/api/app/customers")
  ) {
    return "customers";
  }

  if (
    pathname.startsWith("/app/company") ||
    pathname.startsWith("/api/app/company")
  ) {
    return "company";
  }

  if (
    pathname.startsWith("/app/products") ||
    pathname.startsWith("/api/app/products")
  ) {
    return "products";
  }

  if (
    pathname.startsWith("/app/commerce") ||
    pathname.startsWith("/api/app/commerce")
  ) {
    return "commerce";
  }

  if (
    pathname.startsWith("/app/publishing") ||
    pathname.startsWith("/api/app/publishing")
  ) {
    return "publishing";
  }

  if (
    pathname.startsWith("/app/marketing") ||
    pathname.startsWith("/api/app/marketing")
  ) {
    return "marketing";
  }

  if (
    pathname.startsWith("/app/studio") ||
    pathname.startsWith("/api/app/studio")
  ) {
    return "studio";
  }

  if (pathname.startsWith("/app/agenda-cmo")) {
    return "agenda-cmo";
  }

  if (
    pathname.startsWith("/app/billing") ||
    pathname.startsWith("/api/app/billing")
  ) {
    return "billing";
  }

  return null;
}
