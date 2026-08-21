import { Suspense } from "react";

import AgendaCmoView from "@/components/agenda-cmo/AgendaCmoView";
import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import { db } from "@/lib/db";
import { listScheduledPosts } from "@/lib/studio-schedule";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// Same one-line query already duplicated in proxy.ts, /api/app/studio/credits,
// MarketingPage's getTenantPlanForMarketing, and the Dashboard's
// getTenantPlanForDashboard -- not worth a shared export for a single
// SELECT, per existing precedent in this codebase.
async function getTenantPlanForAgendaCmo(tenantId: number): Promise<string> {
  const result = await db.query<{ plan: string }>(
    `SELECT plan FROM tenants WHERE id = $1;`,
    [tenantId],
  );

  return result.rows[0]?.plan ?? "starter";
}

// Round 6 P1-2 correction: new page, genuinely no reference UI exists
// anywhere for this (see AgendaCmoView.tsx's own comment for its
// list/calendar view + edit/delete-confirm history, and its 2026-08-10
// second-pass comment for the Marketing-calendar merge). The page itself
// stays not gated by plan, same as Studio -- `plan` is only used inside
// AgendaCmoView to decide whether to show the Growth+-gated past-post log
// or the upsell note in its place.
export default async function AgendaCmoPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const [posts, plan] = await Promise.all([
    listScheduledPosts(user.tenantId),
    getTenantPlanForAgendaCmo(user.tenantId),
  ]);

  return (
    // Suspense boundary required by useSearchParams() -- see
    // AgendaCmoView.tsx's own comment on its Round 7 deep-link handling
    // (?status=...), same pattern as BillingView.tsx's page.tsx.
    <Suspense fallback={null}>
      <AgendaCmoView tenantId={user.tenantId} plan={plan} initialPosts={posts} />
    </Suspense>
  );
}
