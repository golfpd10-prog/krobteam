"use client";

import { useEffect, useState } from "react";

type Campaign = {
  id: number;
  requestText: string;
  status: string;
  managerAnalysis: unknown | null;
  finalResult: unknown | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
};

const STATUS_META: Record<string, { label: string; color: string }> = {
  pending: { label: "วางแผนอยู่", color: "#D4A657" },
  running: { label: "กำลังทำ", color: "#2F7A6E" },
  waiting_approval: { label: "รอตรวจสอบ", color: "#D4A657" },
  completed: { label: "เสร็จแล้ว", color: "#8A8577" },
  completed_with_errors: {
    label: "เสร็จแล้ว (มีข้อผิดพลาดบางส่วน)",
    color: "#8A8577",
  },
  failed: { label: "ล้มเหลว", color: "#E85D75" },
  rejected: { label: "ถูกปฏิเสธ", color: "#E85D75" },
  cancelled: { label: "ยกเลิกแล้ว", color: "#8A8577" },
};

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function summarize(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > 90 ? `${trimmed.slice(0, 90)}…` : trimmed;
}

export default function MarketingStrategyTab({
  tenantId,
}: {
  tenantId: number;
}) {
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      const response = await fetch(
        `/api/app/marketing/campaigns?tenantId=${tenantId}`,
        { cache: "no-store" },
      );

      if (!response.ok || isCancelled) {
        return;
      }

      const body = (await response.json()) as { campaigns: Campaign[] };

      if (!isCancelled) {
        setCampaigns(body.campaigns);
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  return (
    <div className="max-w-3xl space-y-3">
      {campaigns === null ? (
        <div className="text-xs text-[#8A8577]">กำลังโหลด…</div>
      ) : campaigns.length === 0 ? (
        <div className="rounded-2xl border border-[#E4DECC] bg-white px-4 py-6 text-center text-xs text-[#8A8577]">
          ยังไม่มีแคมเปญ — เริ่มได้จากการสั่งงาน Marketing Workflow
        </div>
      ) : (
        campaigns.map((campaign) => {
          const meta =
            STATUS_META[campaign.status] ?? STATUS_META.pending;
          const isExpanded = expanded === campaign.id;

          return (
            <div
              key={campaign.id}
              className="rounded-2xl border border-[#E4DECC] bg-white p-4"
            >
              <button
                type="button"
                onClick={() =>
                  setExpanded(isExpanded ? null : campaign.id)
                }
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-[#1C2027]">
                    {summarize(campaign.requestText)}
                  </div>
                  <div className="mt-1 text-[11px] text-[#8A8577]">
                    {formatDate(campaign.createdAt)}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium text-white"
                    style={{ background: meta.color }}
                  >
                    {meta.label}
                  </span>
                  <span className="text-[#8A8577]" aria-hidden>
                    {isExpanded ? "▾" : "▸"}
                  </span>
                </div>
              </button>

              {isExpanded && (
                <div className="mt-3 space-y-3 border-t border-[#E4DECC] pt-3 text-xs">
                  <div>
                    <div className="mb-1 font-medium text-[#1C2027]">
                      คำขอเดิม
                    </div>
                    <p className="whitespace-pre-wrap text-[#1C2027]">
                      {campaign.requestText}
                    </p>
                  </div>

                  {campaign.managerAnalysis !== null ? (
                    <div>
                      <div className="mb-1 font-medium text-[#1C2027]">
                        การวิเคราะห์
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-[#F5F2EA] p-2 text-[11px] text-[#1C2027]">
                        {JSON.stringify(campaign.managerAnalysis, null, 2)}
                      </pre>
                    </div>
                  ) : null}

                  {campaign.finalResult !== null ? (
                    <div>
                      <div className="mb-1 font-medium text-[#1C2027]">
                        ผลลัพธ์
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-[#F5F2EA] p-2 text-[11px] text-[#1C2027]">
                        {JSON.stringify(campaign.finalResult, null, 2)}
                      </pre>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          );
        })
      )}

      <button
        type="button"
        disabled
        title="เร็วๆ นี้"
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#D8D2BE] p-3.5 text-center text-sm text-[#8A8577] opacity-60"
      >
        <span aria-hidden>✦</span>
        ให้ AI ช่วยวางแคมเปญใหม่ (เร็วๆ นี้)
      </button>
    </div>
  );
}
