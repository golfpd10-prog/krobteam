import AgendaCmoView from "@/components/agenda-cmo/AgendaCmoView";
import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import { listScheduledPosts } from "@/lib/studio-schedule";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

// Round 6 P1-2 correction: new page, genuinely no reference UI exists
// anywhere for this (see AgendaCmoView.tsx's own comment) -- MVP list
// view, sorted by scheduled_at, of whatever Studio's โพสต์ tab "ตั้งเวลา"
// action has saved. Not gated by plan, same as Studio itself.
export default async function AgendaCmoPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const posts = await listScheduledPosts(user.tenantId);

  return <AgendaCmoView tenantId={user.tenantId} initialPosts={posts} />;
}
