"use client";

import { useRouter, useSearchParams } from "next/navigation";

import CompanyInfoForm from "@/components/company/CompanyInfoForm";
import KnowledgeBaseManager, {
  type KnowledgeDocumentSummary,
} from "@/components/knowledge-base/KnowledgeBaseManager";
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

type CompanyTab = "profile" | "knowledge";

export default function CompanyTabs({
  companyInfo,
  knowledgeBase,
  initialTab = "profile",
}: {
  companyInfo: CompanyInfo;
  knowledgeBase: KnowledgeBaseDetail | null;
  initialTab?: CompanyTab;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const tab: CompanyTab =
    searchParams.get("tab") === "knowledge" ? "knowledge" : initialTab;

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
      {/* color is inline on both buttons -- globals.css's unlayered
          `button { color: inherit }` beats any Tailwind text-* class on a
          <button>, same convention as the rest of the app (see
          StudioEntityModal.tsx's palette note). */}
      <div className="mb-5 inline-flex rounded-full bg-owner-plane p-1">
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
          onClick={() => setTab("knowledge")}
          className={[
            "rounded-full px-4 py-1.5 text-xs font-semibold transition-colors",
            tab === "knowledge" ? "bg-owner-brand" : "",
          ].join(" ")}
          style={{ color: tab === "knowledge" ? "#ffffff" : "#687292" }}
        >
          ▤ คลังความรู้
        </button>
      </div>

      {tab === "profile" ? (
        <CompanyInfoForm initial={companyInfo} />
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
