import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import SelectPagesForm from "@/components/publishing/SelectPagesForm";
import { db } from "@/lib/db";
import { requireOwnerUser } from "@/lib/owner-auth";
import { PENDING_CONNECTION_COOKIE_NAME } from "@/lib/publishing-pending-connection";

export const dynamic = "force-dynamic";

type PendingPage = {
  pageId: string;
  pageName: string;
};

type PendingConnectionRow = {
  pages_json: PendingPage[];
};

export default async function SelectPagesPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const cookieStore = await cookies();
  const selectionToken = cookieStore.get(
    PENDING_CONNECTION_COOKIE_NAME,
  )?.value;

  if (!selectionToken) {
    redirect(
      "/app/company?tab=connections&fb_error=selection_expired",
    );
  }

  const result = await db.query<PendingConnectionRow>(
    `
      SELECT pages_json
      FROM facebook_pending_connections
      WHERE selection_token = $1
        AND tenant_id = $2
        AND expires_at > NOW();
    `,
    [selectionToken, user.tenantId],
  );

  const row = result.rows[0];

  if (!row) {
    redirect(
      "/app/company?tab=connections&fb_error=selection_expired",
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <SelectPagesForm
        pages={row.pages_json.map((page) => ({
          pageId: page.pageId,
          pageName: page.pageName,
        }))}
      />
    </div>
  );
}
