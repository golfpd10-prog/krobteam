import { type GatedDepartment } from "@/lib/plan-access";

// Owner's explicit decision (after several rounds of discussion, replacing
// the old 5-floor GoblinCompanyBuilding illustration): this dashboard shows
// only department-level cards, never individual persona names -- มะลิ/
// ขนมหวาน/แต้ม etc. only ever surface once the Owner is actually inside a
// department's own page/chat. Brand names dropped the "Krob" prefix
// (2026-08-07 decision, superseding the earlier full-name convention):
// Studio/Marketing/Commerce, not KrobStudio/KrobMarketing/
// KrobCommerce.
//
// Client-safe only -- no `db`/getOwnerEmployeeStatuses import here. The DB
// round trip lives in team-departments-server.ts instead; this file is
// imported directly by DepartmentTeamList.tsx ("use client"), and pulling
// pg (via db.ts) into that bundle breaks the Next.js client build entirely
// (pg's util/types import has no browser equivalent).
export type TeamDepartmentId = "studio" | "marketing" | "commerce";

export type TeamCapability = {
  label: string;
  active: boolean;
};

export type TeamDepartmentDefinition = {
  id: TeamDepartmentId;
  brandName: string;
  href: string;
  // null = never gated by plan (KrobStudio -- every plan including starter
  // includes it, see plan-access.ts). Non-null must match a real
  // GatedDepartment key so planIncludesDepartment()/DEPARTMENT_LABEL apply
  // directly, no re-mapping.
  gatedDepartment: GatedDepartment | null;
  capabilities: TeamCapability[];
  // Icon-avatar background/foreground accent -- decorative/categorical per
  // department (like the mockup's customer-avatar rose/teal/gold/blue/
  // violet palette, which survived the 2026 logo palette refresh
  // unchanged), deliberately NOT the primary brand blue or a semantic
  // status color, so 3 different departments stay visually distinct from
  // each other and from "this is a warning/success/critical" meanings
  // elsewhere on the same dashboard. No icon library is a project
  // dependency (see StudioView.tsx's note); `glyph` is the emoji
  // substitute rendered in its place, same convention as
  // Billing/Studio/Marketing.
  color: string;
  glyph: string;
};

// Capability "active" here is a deliberately fresh mapping, NOT sourced
// from employee-registry.ts's EmployeeProfile.department field -- that
// field predates KrobStudio and tags every image/video/voice/animation
// role as legacy "Marketing", which no longer matches how these are
// actually organized as products. Each active flag below was verified
// directly against the real implementation, not assumed:
//   - KrobStudio "สร้างภาพ": generateImageAssetFile/generateAndReviewImageAsset
//     in image-creator.ts, actually called from
//     src/app/api/krobstudio/chat/route.ts -- confirmed live and working
//     earlier this session (real generated PNG, credit ledger, etc).
//   - KrobStudio video/auto-edit/voice/animation: no run function, no
//     dispatch branch, no UI wiring -- StudioAutoEditTab is a disabled
//     "เร็วๆ นี้" stub, voice_narrator/animationTeam are `reserved: true`
//     in owner-personas.ts.
//   - KrobMarketing "วางแผนกลยุทธ์": /app/marketing's Strategy tab, built
//     and live-verified against real marketing_workflows data this
//     session. "ปฏิทินคอนเทนต์" moved off this list entirely (2026-08-10):
//     the calendar tab was cut from /app/marketing and merged into Agenda
//     CMO (/app/agenda-cmo, not part of TEAM_DEPARTMENTS -- it was never
//     modeled as a department card), so it's no longer a Marketing
//     capability to claim here.
//   - KrobMarketing "วิเคราะห์ผลลัพธ์": /app/marketing's Overview tab only
//     has a follower-count snapshot + publishing_jobs counts -- no Graph
//     API /insights integration exists, so this stays false rather than
//     claiming the analytics tab is fully real.
//   - KrobCommerce: page/API/UI shell exists (src/app/app/commerce,
//     src/components/commerce/*), but no real order-automation backend
//     behind รับ-ส่งออเดอร์/จัดการสต็อก/เชื่อมขนส่ง yet -- all three stay false
//     rather than claiming automation that isn't there.
export const TEAM_DEPARTMENTS: TeamDepartmentDefinition[] = [
  {
    id: "studio",
    brandName: "Studio",
    href: "/app/studio",
    gatedDepartment: null,
    color: "#C19B5D",
    glyph: "🎨",
    capabilities: [
      { label: "สร้างภาพ", active: true },
      { label: "สร้างวิดีโอ", active: false },
      { label: "ตัดต่ออัตโนมัติ", active: false },
      { label: "พากย์เสียง", active: false },
      { label: "แอนิเมชัน", active: false },
    ],
  },
  {
    id: "marketing",
    brandName: "Marketing",
    href: "/app/marketing",
    gatedDepartment: "marketing",
    color: "#8E78A3",
    glyph: "📣",
    capabilities: [
      { label: "วางแผนกลยุทธ์", active: true },
      { label: "วิเคราะห์ผลลัพธ์", active: false },
    ],
  },
  {
    id: "commerce",
    brandName: "Commerce",
    href: "/app/commerce",
    gatedDepartment: "commerce",
    color: "#C7828E",
    glyph: "📦",
    capabilities: [
      { label: "รับ-ส่งออเดอร์", active: false },
      { label: "จัดการสต็อก", active: false },
      { label: "เชื่อมขนส่ง", active: false },
    ],
  },
];

export type TeamDepartmentStatus = TeamDepartmentDefinition & {
  unlocked: boolean;
  // Real signal only for KrobMarketing (aggregated from
  // getOwnerEmployeeStatuses -- true if ANY of the 8 legacy personas has a
  // running marketing_workflow_steps row for this tenant). KrobStudio has
  // no job-queue/session signal wired up yet and KrobCommerce has no
  // backing system at all -- both always false, never fabricated.
  busy: boolean;
  // Only set when locked. Names the plan tier required (derived from the
  // same planIncludesDepartment() truth table PLAN_DEPARTMENTS already
  // encodes -- checking against "growth" tells us whether Growth alone is
  // enough, or Business is required) plus DEPARTMENT_LABEL, per Owner's
  // explicit instruction to reuse both from plan-access.ts directly.
  lockedReason: string | null;
};

// Click-through target for a department row -- unlocked rows go to the
// department's real page, locked rows go straight to the packages tab
// (Owner's rule 7: reuse the UpgradeRequiredModal pattern OR redirect
// directly -- direct redirect chosen here since this page has no
// query-param-driven modal of its own to trigger).
export function resolveTeamDepartmentHref(
  status: TeamDepartmentStatus,
): string {
  return status.unlocked ? status.href : "/app/billing?tab=packages";
}
