import Link from "next/link";

import CompanyTabs from "@/components/company/CompanyTabs";
import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import { getOrderCountForShop, listConnectedShops } from "@/lib/commerce";
import { db } from "@/lib/db";
import { requireOwnerUser } from "@/lib/owner-auth";
import { getPageEngagementStats } from "@/lib/publishing-engagement";
import { getBrandIdentity, getCompanyInfo } from "@/lib/owner-tenant";

export const dynamic = "force-dynamic";

type DocumentRow = {
  id: string;
  document_title: string;
  document_source: string | null;
  document_type: string;
  status: string;
  internal_only: boolean;
  created_at: string;
  updated_at: string;
  chunk_count: number;
};

type SocialAccountRow = {
  id: string;
  page_id: string;
  page_name: string;
  connected_at: string;
  expires_at: string | null;
  status: "active" | "expiring_soon" | "inactive";
};

type InstagramAccountRow = SocialAccountRow & {
  last_validated_at: string | null;
};

export default async function OwnerCompanyPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const { tab } = await searchParams;

  // Same KB row + documents-with-chunk-count query
  // src/app/app/knowledge-bases/page.tsx used to run on its own route --
  // that route is now just a redirect here (see Round 6: KB tab is a full
  // embedded manager, not a summary + link-out anymore).
  //
  // Facebook connection UI (Facebook App Review passed, Owner confirmed):
  // this is now the only place it's shown -- /app/publishing itself just
  // redirects here (see its page.tsx).
  const [companyInfo, brandIdentity, kbResult, accountsResult] =
    await Promise.all([
      getCompanyInfo(user.tenantId),
      getBrandIdentity(user.tenantId),
      db.query<{
        id: string;
        kb_name: string;
        kb_description: string | null;
      }>(
        `SELECT id, kb_name, kb_description FROM knowledge_bases
         WHERE tenant_id = $1 AND status = 'active'
         ORDER BY created_at ASC LIMIT 1;`,
        [user.tenantId],
      ),
      db.query<SocialAccountRow>(
        `
          SELECT id, page_id, page_name, connected_at, expires_at, status
          FROM social_accounts
          WHERE tenant_id = $1 AND platform = 'facebook'
          ORDER BY connected_at DESC;
        `,
        [user.tenantId],
      ),
    ]);

  const socialAccounts = await Promise.all(
    accountsResult.rows.map(async (row) => {
      const stats = await getPageEngagementStats(Number(row.id));

      return {
        id: Number(row.id),
        pageId: row.page_id,
        pageName: row.page_name,
        connectedAt: row.connected_at,
        expiresAt: row.expires_at,
        status: row.status,
        followerCount: stats?.followersCount ?? stats?.fanCount ?? null,
      };
    }),
  );

  // Self-use Instagram connection (2026-08-17) -- see
  // InstagramAccountSummary's own comment (ConnectionsManager.tsx) for
  // why there's no connect/callback flow to reuse here, unlike Facebook.
  // At most one row per tenant today, but queried the same shape as
  // Facebook's list in case that changes.
  const instagramAccountsResult = await db.query<InstagramAccountRow>(
    `
      SELECT id, page_id, page_name, connected_at, expires_at, status, last_validated_at
      FROM social_accounts
      WHERE tenant_id = $1 AND platform = 'instagram'
      ORDER BY connected_at DESC;
    `,
    [user.tenantId],
  );

  const instagramAccounts = instagramAccountsResult.rows.map((row) => ({
    id: Number(row.id),
    pageId: row.page_id,
    pageName: row.page_name,
    connectedAt: row.connected_at,
    expiresAt: row.expires_at,
    lastValidatedAt: row.last_validated_at,
    status: row.status,
  }));

  // TikTok Content Posting connections (2026-09-01) -- real per-tenant
  // OAuth connect flow (see tiktok-content/connect+callback/route.ts),
  // same query shape as Facebook's above. No engagement-stats call
  // exists for this platform, so followerCount is always null here (same
  // as SocialAccountSummary's own type allows for Facebook rows before
  // their stats resolve).
  const tiktokAccountsResult = await db.query<SocialAccountRow>(
    `
      SELECT id, page_id, page_name, connected_at, expires_at, status
      FROM social_accounts
      WHERE tenant_id = $1 AND platform = 'tiktok'
      ORDER BY connected_at DESC;
    `,
    [user.tenantId],
  );

  const tiktokAccounts = tiktokAccountsResult.rows.map((row) => ({
    id: Number(row.id),
    pageId: row.page_id,
    pageName: row.page_name,
    connectedAt: row.connected_at,
    expiresAt: row.expires_at,
    status: row.status,
    followerCount: null,
  }));

  // Lazada connections for the same "การเชื่อมต่อ" tab -- only platform
  // with a real OAuth backend besides Facebook (see
  // src/app/api/app/commerce/lazada/*). listConnectedShops returns every
  // platform for the tenant (including 'manual'/'shopee' rows that have no
  // real connect flow yet); filtered to lazada here since that's the only
  // one this tab has UI for.
  const allShops = await listConnectedShops(user.tenantId);
  const lazadaShopRows = allShops.filter((shop) => shop.platform === "lazada");

  const lazadaShops = await Promise.all(
    lazadaShopRows.map(async (shop) => ({
      id: shop.id,
      shopName: shop.shopName,
      rawShopName: shop.rawShopName,
      displayName: shop.displayName,
      connectedAt: shop.connectedAt,
      orderCount: await getOrderCountForShop(shop.id),
      externalAccountId: shop.externalAccountId,
      lastSyncedAt: shop.lastSyncedAt,
      lastSyncStatus: shop.lastSyncStatus,
      lastSyncError: shop.lastSyncError,
    })),
  );

  // TikTok Shop connections for the same tab -- no order-sync job exists
  // for this platform yet (see src/app/api/app/commerce/tiktok-shop/*'s
  // own comments), so lastSyncedAt/lastSyncStatus/lastSyncError stay null
  // for every row here, same as a freshly-connected Lazada shop.
  const tiktokShopRows = allShops.filter(
    (shop) => shop.platform === "tiktok_shop",
  );

  const tiktokShops = await Promise.all(
    tiktokShopRows.map(async (shop) => ({
      id: shop.id,
      shopName: shop.shopName,
      rawShopName: shop.rawShopName,
      displayName: shop.displayName,
      connectedAt: shop.connectedAt,
      orderCount: await getOrderCountForShop(shop.id),
      externalAccountId: shop.externalAccountId,
      lastSyncedAt: shop.lastSyncedAt,
      lastSyncStatus: shop.lastSyncStatus,
      lastSyncError: shop.lastSyncError,
    })),
  );

  if (!companyInfo) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16 text-center">
        <h1 className="text-xl font-bold text-owner-ink">
          ข้อมูลบริษัท
        </h1>
        <p className="mt-3 text-sm leading-6 text-owner-ink-2">
          ไม่พบข้อมูลร้านของคุณ กรุณาลองใหม่อีกครั้งค่ะ
        </p>
      </div>
    );
  }

  const knowledgeBase = kbResult.rows[0] ?? null;

  const documentsResult = knowledgeBase
    ? await db.query<DocumentRow>(
        `
          SELECT
            d.id, d.document_title, d.document_source, d.document_type,
            d.status, d.internal_only, d.created_at, d.updated_at,
            COUNT(c.id)::int AS chunk_count
          FROM knowledge_documents d
          LEFT JOIN knowledge_chunks c ON c.document_id = d.id
          WHERE d.knowledge_base_id = $1 AND d.tenant_id = $2 AND d.status = 'active'
            AND d.internal_only = false
          GROUP BY d.id
          ORDER BY d.created_at DESC;
        `,
        [knowledgeBase.id, user.tenantId],
      )
    : null;

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-7 sm:py-8 lg:px-[clamp(20px,4vw,54px)] lg:py-[42px] lg:pb-[72px]">
      <div className="rounded-[18px] border border-owner-border bg-owner-surface px-5 py-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)] sm:px-6 sm:py-6">
        <div className="text-[15px] font-bold text-owner-ink">
          ข้อมูลบริษัท
        </div>
        <div className="mb-4 text-[12.5px] text-owner-ink-2">
          ข้อมูลนี้มะลิจะใช้อ้างอิงเวลาทำงานให้ร้านของคุณ และใช้แสดงในระบบ
        </div>

        <CompanyTabs
          tenantId={user.tenantId}
          companyInfo={companyInfo}
          brandIdentity={
            brandIdentity ?? {
              toneOfVoice: null,
              targetAudience: null,
              brandKeywords: [],
            }
          }
          initialTab={
            tab === "knowledge"
              ? "knowledge"
              : tab === "connections"
                ? "connections"
                : tab === "brand"
                  ? "brand"
                  : "profile"
          }
          socialAccounts={socialAccounts}
          lazadaShops={lazadaShops}
          tiktokShops={tiktokShops}
          instagramAccounts={instagramAccounts}
          tiktokAccounts={tiktokAccounts}
          knowledgeBase={
            knowledgeBase
              ? {
                  id: Number(knowledgeBase.id),
                  name: knowledgeBase.kb_name,
                  documents: (documentsResult?.rows ?? []).map((row) => ({
                    id: Number(row.id),
                    title: row.document_title,
                    source: row.document_source,
                    type: row.document_type,
                    internalOnly: row.internal_only,
                    createdAt: row.created_at,
                    updatedAt: row.updated_at,
                    chunkCount: row.chunk_count,
                  })),
                }
              : null
          }
        />

        <hr className="my-5 border-owner-grid" />

        <p className="text-[12.5px] text-owner-ink-2">
          ข้อมูลสินค้า เมนู ราคา และโปรโมชั่น ย้ายไปอยู่ที่หน้า{" "}
          <Link
            href="/app/products"
            prefetch={false}
            className="font-semibold text-owner-brand-dark"
          >
            &quot;สินค้า&quot;
          </Link>{" "}
          แยกต่างหากแล้ว →
        </p>
      </div>
    </div>
  );
}
