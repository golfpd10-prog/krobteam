import { notFound } from "next/navigation";

import ScheduledPostDetailView from "@/components/agenda-cmo/ScheduledPostDetailView";
import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import { db } from "@/lib/db";
import { getScheduledPostDetail } from "@/lib/studio-schedule";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// Same duplicated one-line query as agenda-cmo/page.tsx's own
// getTenantPlanForAgendaCmo -- not worth a shared export for one SELECT,
// per existing precedent in this codebase.
async function getTenantPlanForAgendaCmo(tenantId: number): Promise<string> {
  const result = await db.query<{ plan: string }>(
    `SELECT plan FROM tenants WHERE id = $1;`,
    [tenantId],
  );

  return result.rows[0]?.plan ?? "starter";
}

type RouteParams = { id: string };

// Agenda CMO auto-publish worker, Round 5 (2026-08-27): job-detail page --
// content/schedule, per-channel status, attempt/retry history, provider
// post id/URL where available, and the full manual-recovery action set
// (blocked-overdue/needs_review/manual retry/cancel). Not gated by plan
// itself, matching the list page -- ScheduledPostDetailView does its own
// per-section gating for anything decision 5 keeps Growth+-only.
export default async function ScheduledPostDetailPage({
  params,
}: {
  params: Promise<RouteParams>;
}) {
  const { id } = await params;
  const scheduledPostId = /^\d+$/.test(id) ? Number(id) : null;

  if (scheduledPostId === null) {
    notFound();
  }

  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const [detail, plan] = await Promise.all([
    getScheduledPostDetail(user.tenantId, scheduledPostId),
    getTenantPlanForAgendaCmo(user.tenantId),
  ]);

  if (!detail) {
    notFound();
  }

  return (
    <ScheduledPostDetailView tenantId={user.tenantId} plan={plan} initialDetail={detail} />
  );
}
