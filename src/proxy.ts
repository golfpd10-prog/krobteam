import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { getSessionUser, SESSION_COOKIE_NAME } from "@/lib/auth-session";
import { db } from "@/lib/db";
import {
  gatedDepartmentForPath,
  planIncludesDepartment,
} from "@/lib/plan-access";
import {
  moduleForPath,
  parseEnabledModules,
  tenantHasModule,
} from "@/lib/module-access";

// Paths reachable with no session at all.
const PUBLIC_PATHS = new Set([
  "/login",
  "/signup",
  "/privacy",
  "/terms",
  "/data-deletion",
  "/contact",
  // TikTok for Developers domain verification (Content Posting API app,
  // separate credentials from the existing TikTok Shop integration) --
  // TikTok's verifier fetches this with no session/cookies at all, same
  // reasoning as the Facebook/TikTok App Review paths below. Static file
  // lives at public/tiktokZF4W1UVWQRd4s933i8SwRF9GF3bJeaOn.txt.
  "/tiktokZF4W1UVWQRd4s933i8SwRF9GF3bJeaOn.txt",
]);

function isPublicPath(pathname: string): boolean {
  return (
    PUBLIC_PATHS.has(pathname) ||
    pathname.startsWith("/api/auth/") ||
    // Facebook/TikTok App Review must reach these with no session, and
    // Facebook's own data-deletion callback calls in with no cookies at all.
    pathname === "/api/facebook/data-deletion-callback" ||
    // Cross-tenant system routes (see src/lib/publishing-cron-auth.ts),
    // called by a host crontab entry, not a browser -- no Owner session
    // exists to check. Each auths itself via a CRON_SECRET header instead
    // -- proxy would otherwise 401 them before that check ever runs (the
    // exact bug discovered 2026-08-12: retry-failed-workflows was missing
    // here and had been silently failing its entire hourly run history as
    // a result, and sync-lazada-orders hit the same thing on its very
    // first real cron firing). refresh-instagram-token hit the identical
    // bug a third time (found 2026-08-21 while surveying for the Agenda
    // CMO auto-publish worker plan): every single run since the route was
    // added on 2026-08-17 had 401'd, confirmed live via
    // /var/log/instagram-token-refresh-cron.log -- Instagram tokens have
    // never actually been auto-refreshed. Any new /api/system/* cron
    // route MUST be added here, or it silently never runs.
    pathname === "/api/system/publishing/check-token-expiry" ||
    pathname === "/api/system/publishing/refresh-instagram-token" ||
    // TikTok Content Posting token refresh cron (2026-09-01) -- added
    // here in the SAME commit as the route itself, specifically to avoid
    // becoming the fourth instance of the "cron route silently 401s
    // forever" bug this allowlist's own comment above describes.
    pathname === "/api/system/publishing/refresh-tiktok-content-token" ||
    // TikTok Content async-processing poll cron (2026-09-03) -- added
    // here in the SAME commit as the route itself, same reasoning as
    // refresh-tiktok-content-token above.
    pathname === "/api/system/publishing/poll-tiktok-processing" ||
    // Agenda CMO auto-publish worker, Round 2 (2026-08-22) -- added here
    // in the SAME commit as the route itself, specifically to avoid
    // becoming the fourth instance of the bug described above.
    pathname === "/api/system/publishing/auto-publish-scheduled-posts" ||
    pathname === "/api/system/marketing/retry-failed-workflows" ||
    pathname === "/api/system/commerce/sync-lazada-orders" ||
    // TikTok Shop token refresh (6-hourly). Missing from this list from the
    // day the route was added until 2026-12-16: 470 of 475 cron runs 401'd
    // here, so the shop's token was never refreshed (fifth instance of the
    // bug described above).
    pathname === "/api/system/commerce/refresh-tiktok-shop-token" ||
    // Leads 2-year retention purge (2026-12-16) -- added in the SAME commit
    // as the route, same reasoning as above.
    pathname === "/api/system/leads/purge-expired"
  );
}

// Owner realm: the Owner-facing pages (Phase 2 builds these under /app) and
// a reserved /api/app/* namespace for any Owner-scoped API routes added
// later. Anything NOT in this realm and not public is the Admin realm
// (today's existing top-level pages/APIs, unmoved -- see Phase 1 notes).
function isOwnerRealm(pathname: string): boolean {
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname === "/api/app" ||
    pathname.startsWith("/api/app/")
  );
}

// Existing Admin-era API routes that Owner pages also call directly
// (Approve/Reject, chat, content revision/download). These are NOT
// Owner-exclusive -- both roles may reach them -- but each route is
// responsible for deriving the tenant to act on from the session (see
// src/lib/owner-scope.ts) rather than trusting a client-supplied tenantId,
// so an Owner session can't be pointed at another tenant's data by editing

// the request. Kept as an explicit, narrow allowlist rather than a broad
// prefix so new /api/tasks/[id]/* admin-only routes aren't accidentally
// opened to Owners by default.
function isSharedApiPath(pathname: string): boolean {
  if (pathname.startsWith("/api/secretary-mali/")) {
    return true;
  }

  // KrobStudio's chat route mirrors Secretary Mali's session/message_logs
  // pattern (see src/app/api/krobstudio/chat/route.ts) but isn't under
  // /api/app/* like the rest of KrobStudio's routes -- same allowlist
  // treatment as /api/secretary-mali/ above, for the same reason: the
  // route itself derives/checks tenant from the session.
  if (pathname.startsWith("/api/krobstudio/")) {
    return true;
  }

  if (
    pathname === "/api/approvals" ||
    pathname.startsWith("/api/approvals/")
  ) {
    return true;
  }

  if (pathname.startsWith("/api/marketing/workflows/")) {
    return true;
  }

  // Sub-paths only (list-all-tenants /api/knowledge-bases itself stays
  // Admin-only) -- each route derives/checks tenant from the session, same
  // pattern as the routes above.
  if (pathname.startsWith("/api/knowledge-bases/")) {
    return true;
  }

  const segments = pathname.split("/").filter(Boolean);

  if (
    segments[0] === "api" &&
    segments[1] === "tasks" &&
    segments[2]
  ) {
    if (segments.length === 3) {
      return true;
    }

    if (segments.length === 4 && segments[3] === "content") {
      return true;
    }
  }

  return false;
}

async function needsOnboarding(tenantId: number): Promise<boolean> {
  const result = await db.query<{ onboarding_completed_at: string | null }>(
    `SELECT onboarding_completed_at FROM tenants WHERE id = $1;`,
    [tenantId],
  );

  return (result.rows[0]?.onboarding_completed_at ?? null) === null;
}

async function getTenantPlan(tenantId: number): Promise<string> {
  const result = await db.query<{ plan: string }>(
    `SELECT plan FROM tenants WHERE id = $1;`,
    [tenantId],
  );

  return result.rows[0]?.plan ?? "starter";
}

async function getTenantEnabledModules(
  tenantId: number,
): Promise<string[] | null> {
  const result = await db.query<{ enabled_modules: string[] | null }>(
    `SELECT enabled_modules FROM tenants WHERE id = $1;`,
    [tenantId],
  );

  return result.rows[0]?.enabled_modules ?? null;
}

export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Agency-site contact form (plan approved 2026-12-11): this exact path
  // and POST only -- deliberately NOT a /api/public/ prefix in
  // isPublicPath(), so GET/other methods here and any other /api/public/*
  // path still need a session. The route itself rate-limits and validates.
  if (pathname === "/api/public/leads" && request.method === "POST") {
    return NextResponse.next();
  }

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const token = request.cookies.get(
    SESSION_COOKIE_NAME,
  )?.value;

  const user = token ? await getSessionUser(token) : null;
  const isApiPath = pathname.startsWith("/api/");

  if (!user) {
    if (isApiPath) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 },
      );
    }

    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Owner realm accepts both roles (Admins get to preview the Owner-facing
  // UI, useful for support -- the spec calls blocking Admin from /app/*
  // optional, unlike the reverse).
  if (isOwnerRealm(pathname)) {
    // First-login onboarding wizard: only for actual page navigations (not
    // API calls, which need to reach /api/app/onboarding/skip|complete to
    // ever clear the flag) and only for a real tenant (Admin preview mode
    // has tenantId === null, nothing to onboard).
    if (
      !isApiPath &&
      pathname !== "/app/onboarding" &&
      user.tenantId !== null &&
      (await needsOnboarding(user.tenantId))
    ) {
      return NextResponse.redirect(new URL("/app/onboarding", request.url));
    }

    // Department gating by tenants.plan (Starter=Studio only, Growth=
    // +Marketing, Business=+Commerce -- see src/lib/plan-access.ts).
    // Admin preview mode (tenantId === null) bypasses this the same way it
    // bypasses onboarding above -- nothing to gate against without a real
    // tenant. KrobStudio itself is never gated (gatedDepartmentForPath
    // returns null for it), matching every plan including Starter.
    const requiredDepartment = gatedDepartmentForPath(pathname);

    if (requiredDepartment && user.tenantId !== null) {
      const plan = await getTenantPlan(user.tenantId);

      if (!planIncludesDepartment(plan, requiredDepartment)) {
        if (isApiPath) {
          return NextResponse.json(
            {
              error: "Forbidden",
              message: "แพ็กเกจปัจจุบันไม่ครอบคลุมแผนกนี้",
              requiredDepartment,
            },
            { status: 403 },
          );
        }

        // Redirects to a page every plan can reach (never the blocked page
        // itself) with a query flag UpgradeRequiredModal (mounted in
        // src/app/app/layout.tsx) picks up to show the "อัพเกรดแพ็กเกจ"
        // popup -- closing it just clears the flag, leaving the Owner on
        // this already-accessible page, matching "ปิดป๊อปอัพแล้วเด้งกลับไป
        // หน้าที่มีสิทธิ์ใช้งานอยู่".
        const upgradeUrl = new URL("/app", request.url);
        upgradeUrl.searchParams.set(
          "upgradeRequired",
          requiredDepartment,
        );
        return NextResponse.redirect(upgradeUrl);
      }
    }

    // Per-tenant module visibility (tenants.enabled_modules -- see
    // src/lib/module-access.ts). Sibling check to the plan gate above,
    // independent of it: a tenant can be restricted by plan, by
    // enabled_modules, by both, or by neither. Admin preview mode
    // (tenantId === null) bypasses this the same way it bypasses the
    // other two gates above -- nothing to check against without a real
    // tenant. moduleForPath() never returns a module for the bare /app
    // dashboard path itself -- see its own comment for why (the
    // unconditional post-login redirect target).
    const requiredModule = moduleForPath(pathname);

    if (requiredModule && user.tenantId !== null) {
      const rawEnabledModules = await getTenantEnabledModules(user.tenantId);
      const enabledModules = parseEnabledModules(rawEnabledModules);

      if (!tenantHasModule(enabledModules, requiredModule)) {
        if (isApiPath) {
          return NextResponse.json(
            { error: "Forbidden", message: "ไม่มีสิทธิ์เข้าถึงส่วนนี้" },
            { status: 403 },
          );
        }

        return NextResponse.redirect(new URL("/app", request.url));
      }
    }

    return NextResponse.next();
  }

  // Shared API routes accept both roles too -- the route itself enforces
  // tenant scoping from the session.
  if (isApiPath && isSharedApiPath(pathname)) {
    return NextResponse.next();
  }

  // Everything else is the Admin realm: an Owner session must be sent back
  // to their own realm rather than merely blocked, matching "Owner ที่
  // พยายามเข้า /admin/* ต้องถูกกันไว้" from the spec.
  if (user.role !== "admin") {
    if (isApiPath) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403 },
      );
    }

    return NextResponse.redirect(new URL("/app", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // krobteam-icon.png: the icon-only crop of the KrobTeam logo used in
    // the Privacy Policy / Terms of Service header (PublicLegalShell) and
    // as the source for apple-icon.png below -- must be reachable with no
    // session, same reasoning as krobteam-logo-circle.png. apple-icon.png
    // is Next.js's generated Route Handler for the apple-touch-icon file
    // convention (src/app/apple-icon.png), not a static public/ file, but
    // it hits this same matcher and needs the same carve-out (TikTok App
    // Review 2026-09-04: reviewer must see the app icon with no session).
    "/((?!_next/static|_next/image|media|krobteam-company-assets|krobteam-logo-circle.png|krobteam-icon.png|apple-icon.png|favicon.ico).*)",
  ],
};
