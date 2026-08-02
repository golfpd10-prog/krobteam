import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import StudioView from "@/components/studio/StudioView";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function StudioPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  return (
    <div className="px-7 py-6">
      <StudioView tenantId={user.tenantId} />
    </div>
  );
}
