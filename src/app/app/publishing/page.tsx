import Link from "next/link";

import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import PublishingManager from "@/components/publishing/PublishingManager";
import PublishingStatusBanner from "@/components/publishing/PublishingStatusBanner";
import { db } from "@/lib/db";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

type SocialAccountRow = {
  id: string;
  page_id: string;
  page_name: string;
  connected_at: string;
};

export default async function PublishingPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const accountsResult = await db.query<SocialAccountRow>(
    `
      SELECT id, page_id, page_name, connected_at
      FROM social_accounts
      WHERE tenant_id = $1 AND platform = 'facebook'
      ORDER BY connected_at DESC;
    `,
    [user.tenantId],
  );

  const accounts = accountsResult.rows.map((row) => ({
    id: Number(row.id),
    pageId: row.page_id,
    pageName: row.page_name,
    connectedAt: row.connected_at,
  }));

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <PublishingStatusBanner />

      <div className="mb-3 flex justify-end">
        <Link
          href="/app/publishing/connect"
          className="text-[12.5px] font-semibold text-owner-brand hover:underline"
        >
          จัดการการเชื่อมต่อ
        </Link>
      </div>

      {accounts.length === 0 ? (
        <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-8 text-center shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <div className="text-[13.5px] font-semibold text-owner-ink">
            ยังไม่ได้เชื่อมต่อ Facebook Page
          </div>
          <p className="mt-1 text-[12.5px] text-owner-ink-2">
            เชื่อมต่อ Page ก่อนเพื่อเริ่มโพสต์รูปหรือวิดีโอ
          </p>

          <Link
            href="/app/publishing/connect"
            className="mt-4 inline-block rounded-lg bg-owner-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:opacity-90"
          >
            เชื่อมต่อ Facebook Page
          </Link>
        </div>
      ) : (
        <PublishingManager initialAccounts={accounts} />
      )}
    </div>
  );
}
