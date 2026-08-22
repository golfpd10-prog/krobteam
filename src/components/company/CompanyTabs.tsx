"use client";

import { useRouter, useSearchParams } from "next/navigation";

import BrandIdentityTab from "@/components/company/BrandIdentityTab";
import CompanyInfoForm from "@/components/company/CompanyInfoForm";
import KnowledgeBaseManager, {
  type KnowledgeDocumentSummary,
} from "@/components/knowledge-base/KnowledgeBaseManager";
import ConnectionsManager, {
  type CommerceShopSummary,
  type InstagramAccountSummary,
  type SocialAccountSummary,
} from "@/components/publishing/ConnectionsManager";
import type { BrandIdentity } from "@/lib/brand-identity-types";
import type { CompanyInfo } from "@/lib/owner-tenant";

// Round 6 (Owner confirmed): the KB tab is now a full embedded
// KnowledgeBaseManager, not a summary + link out to /app/knowledge-bases
// -- that route is now just a redirect back here (see its page.tsx).
// Supersedes the 2026-08-07 decision this comment used to describe.
type KnowledgeBaseDetail = {
  id: number;
  name: string;
  documents: KnowledgeDocumentSummary[];
};

type CompanyTab = "profile" | "brand" | "knowledge" | "connections";

// TikTok Content Posting connect flow (2026-09-01) -- tiktok-content/
// callback/route.ts redirects back here with one of these two query
// params. Same "known codes get a friendlier message, anything else
// falls back to the raw string" shape as PublishingStatusBanner.tsx's
// FB_ERROR_MESSAGES, but inlined here (not that shared component) since
// this tab has no other reason to import a Facebook-flow-specific banner
// and the two error vocabularies don't overlap.
const TIKTOK_ERROR_MESSAGES: Record<string, string> = {
  invalid_state:
    "Your connection session expired or is invalid. Please try connecting again.",
  access_denied: "TikTok connection was cancelled.",
};

export default function CompanyTabs({
  tenantId,
  companyInfo,
  brandIdentity,
  knowledgeBase,
  socialAccounts,
  lazadaShops,
  instagramAccounts,
  tiktokAccounts,
  initialTab = "profile",
}: {
  tenantId: number;
  companyInfo: CompanyInfo;
  brandIdentity: BrandIdentity;
  knowledgeBase: KnowledgeBaseDetail | null;
  socialAccounts: SocialAccountSummary[];
  lazadaShops: CommerceShopSummary[];
  instagramAccounts: InstagramAccountSummary[];
  tiktokAccounts: SocialAccountSummary[];
  initialTab?: CompanyTab;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const tabParam = searchParams.get("tab");
  const tab: CompanyTab =
    tabParam === "knowledge" ||
    tabParam === "connections" ||
    tabParam === "brand"
      ? tabParam
      : initialTab;

  const tiktokConnected = searchParams.get("tiktok_connected");
  const tiktokError = searchParams.get("tiktok_error");

  function setTab(next: CompanyTab) {
    const params = new URLSearchParams(searchParams.toString());

    if (next === "profile") {
      params.delete("tab");
    } else {
      params.set("tab", next);
    }

    const query = params.toString();
    router.replace(query ? `/app/company?${query}` : "/app/company");
  }

  return (
    <div>
      {/* color is inline on every button -- globals.css's unlayered
          `button { color: inherit }` beats any Tailwind text-* class on a
          <button>, same convention as the rest of the app (see
          StudioEntityModal.tsx's palette note). */}
      <div className="mb-5 inline-flex flex-wrap rounded-full bg-owner-plane p-1">
        <button
          type="button"
          onClick={() => setTab("profile")}
          className={[
            "rounded-full px-4 py-1.5 text-xs font-semibold transition-colors",
            tab === "profile" ? "bg-owner-brand" : "",
          ].join(" ")}
          style={{ color: tab === "profile" ? "#ffffff" : "#687292" }}
        >
          ▣ ข้อมูลพื้นฐาน
        </button>

        <button
          type="button"
          onClick={() => setTab("brand")}
          className={[
            "rounded-full px-4 py-1.5 text-xs font-semibold transition-colors",
            tab === "brand" ? "bg-owner-brand" : "",
          ].join(" ")}
          style={{ color: tab === "brand" ? "#ffffff" : "#687292" }}
        >
          ✦ ตัวตนแบรนด์
        </button>

        <button
          type="button"
          onClick={() => setTab("knowledge")}
          className={[
            "rounded-full px-4 py-1.5 text-xs font-semibold transition-colors",
            tab === "knowledge" ? "bg-owner-brand" : "",
          ].join(" ")}
          style={{ color: tab === "knowledge" ? "#ffffff" : "#687292" }}
        >
          ▤ คลังความรู้
        </button>

        {/* Duplicated UI/data with /app/publishing on purpose -- standing
            rule, kept dual until the Owner says the Facebook App Review
            period is over. */}
        <button
          type="button"
          onClick={() => setTab("connections")}
          className={[
            "rounded-full px-4 py-1.5 text-xs font-semibold transition-colors",
            tab === "connections" ? "bg-owner-brand" : "",
          ].join(" ")}
          style={{ color: tab === "connections" ? "#ffffff" : "#687292" }}
        >
          ◫ การเชื่อมต่อ
        </button>
      </div>

      {tab === "profile" ? (
        <CompanyInfoForm initial={companyInfo} />
      ) : tab === "brand" ? (
        <BrandIdentityTab tenantId={tenantId} initial={brandIdentity} />
      ) : tab === "connections" ? (
        <>
          {tiktokConnected ? (
            <p className="mb-5 rounded-lg bg-emerald-50 px-3 py-2 text-[12.5px] font-semibold text-emerald-800">
              TikTok account connected successfully
            </p>
          ) : null}

          {tiktokError ? (
            <p className="mb-5 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
              {TIKTOK_ERROR_MESSAGES[tiktokError] ?? tiktokError}
            </p>
          ) : null}

          <ConnectionsManager
            initialAccounts={socialAccounts}
            initialLazadaShops={lazadaShops}
            initialInstagramAccounts={instagramAccounts}
            initialTikTokAccounts={tiktokAccounts}
          />
        </>
      ) : knowledgeBase ? (
        <KnowledgeBaseManager
          knowledgeBaseId={knowledgeBase.id}
          knowledgeBaseName={knowledgeBase.name}
          initialDocuments={knowledgeBase.documents}
        />
      ) : (
        <p className="text-[12.5px] leading-6 text-owner-muted">
          ยังไม่มีคลังความรู้สำหรับร้านของคุณ กรุณาติดต่อทีมงานค่ะ
        </p>
      )}
    </div>
  );
}
