import LegacyReviewView from "@/components/agenda-cmo/LegacyReviewView";
import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import { listLegacyScheduledPosts } from "@/lib/studio-schedule";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// Agenda CMO auto-publish worker, Round 4 (2026-08-25): every schedule
// the tenant owns that has never had auto-publish consent granted (see
// listLegacyScheduledPosts's own comment) -- one place the Owner reviews
// them all before the worker is ever turned on. Same server-component
// pattern as /app/agenda-cmo itself: requireOwnerUser, fetch initial
// data server-side, hand off to a client component for the interactive
// per-item/bulk review flow.
export default async function LegacyReviewPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const posts = await listLegacyScheduledPosts(user.tenantId);

  return <LegacyReviewView tenantId={user.tenantId} initialPosts={posts} />;
}
