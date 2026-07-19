import { redirect } from "next/navigation";

import { ApprovalError, getApprovalById } from "@/lib/approvals";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

// Approval detail as its own page is gone -- Approve/Reject/revise now live
// directly in Task Detail (see src/app/app/tasks/[id]/page.tsx). Rather
// than a blanket redirect to the activity list, resolve the approval's
// Task and send the Owner straight to it; only fall back to the generic
// list if the approval doesn't exist or belongs to another tenant.
export default async function OwnerApprovalRedirectPage({
  params,
}: PageProps) {
  const user = await requireOwnerUser();
  const { id } = await params;
  const approvalId = Number(id);

  if (Number.isInteger(approvalId) && approvalId > 0) {
    try {
      const approval = await getApprovalById(approvalId, {
        tenantId: user.tenantId ?? undefined,
      });

      if (approval) {
        redirect(`/app/tasks/${approval.taskId}`);
      }
    } catch (error) {
      if (!(error instanceof ApprovalError)) {
        throw error;
      }
    }
  }

  redirect("/app/activity");
}
