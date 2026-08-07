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
    <Suspense fallback={null}>
      <BillingView tenantId={user.tenantId} />
    </Suspense>
  );
}
