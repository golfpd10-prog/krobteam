import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import StudioView from "@/components/studio/StudioView";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function StudioPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  return <StudioView tenantId={user.tenantId} />;
}
