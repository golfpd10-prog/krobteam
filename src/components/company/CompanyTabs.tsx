"use client";

import Link from "next/link";
import { useState } from "react";

import CompanyInfoForm from "@/components/company/CompanyInfoForm";
import type { CompanyInfo } from "@/lib/owner-tenant";

// Owner's decision (2026-08-07): Knowledge Base shows as a tab here to
// match the mockup's company-nav ("ข้อมูลพื้นฐาน"/"คลังความรู้"), but the
// route/backend stay exactly as they are -- getOwnKnowledgeBases (already
// used by layout.tsx/ChatWidgetProvider, 60s-cached) is reused here rather
// than duplicating that query, and the tab only shows a summary + a link
// out to the full manager at /app/knowledge-bases (KnowledgeBaseManager),
// not an embedded copy of it -- that page's own upload/document/chunk
// interactions are unrelated to this visual-only pass.
type KnowledgeBaseSummary = {
  id: number;
  name: string;
  description: string | null;
  documentCount: number;
  chunkCount: number;
};

type CompanyTab = "profile" | "knowledge";

export default function CompanyTabs({
  companyInfo,
  knowledgeBase,
}: {
  companyInfo: CompanyInfo;
  knowledgeBase: KnowledgeBaseSummary | null;
}) {
  const [tab, setTab] = useState<CompanyTab>("profile");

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
      ) : (
        <div>
          <div className="mb-4 text-[12.5px] text-owner-ink-2">
            เอกสารและข้อมูลที่มะลิใช้อ้างอิงตอนทำงานให้ร้านของคุณ
          </div>

          {knowledgeBase ? (
            <>
              <div className="mb-4 grid grid-cols-2 divide-x divide-owner-border overflow-hidden rounded-[11px] border border-owner-border sm:grid-cols-2">
                <div className="px-4 py-3.5 text-center">
                  <div className="text-[11px] text-owner-muted">
                    เอกสารทั้งหมด
                  </div>
                  <div className="mt-1 text-[18px] font-bold text-owner-ink">
                    {knowledgeBase.documentCount}
                  </div>
                </div>

                <div className="px-4 py-3.5 text-center">
                  <div className="text-[11px] text-owner-muted">
                    ส่วนข้อมูลที่พร้อมใช้
                  </div>
                  <div className="mt-1 text-[18px] font-bold text-owner-ink">
                    {knowledgeBase.chunkCount}
                  </div>
                </div>
              </div>

              <div className="rounded-[11px] border border-owner-border bg-owner-plane px-4 py-3.5">
                <div className="text-[13px] font-semibold text-owner-ink">
                  {knowledgeBase.name}
                </div>
                {knowledgeBase.description ? (
                  <div className="mt-1 text-[12px] text-owner-ink-2">
                    {knowledgeBase.description}
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <p className="mb-4 text-[12.5px] leading-6 text-owner-muted">
              ยังไม่มีคลังความรู้ในระบบ
            </p>
          )}

          <Link
            href="/app/knowledge-bases"
            prefetch={false}
            className="mt-4 inline-flex min-h-[40px] items-center justify-center rounded-[10px] bg-owner-brand px-4 text-[13px] font-semibold text-white hover:bg-owner-brand-dark"
          >
            จัดการคลังความรู้ทั้งหมด →
          </Link>
        </div>
      )}
    </div>
  );
}
