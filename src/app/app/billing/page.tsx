import { Suspense } from "react";

import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import BillingView from "@/components/billing/BillingView";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  return (
    <div className="px-7 py-6">
      <Suspense fallback={null}>
        <BillingView tenantId={user.tenantId} />
      </Suspense>
    </div>
  );
}
