"use client";

import { useEffect, useState } from "react";

import Skeleton from "@/components/ui/Skeleton";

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
  pending: { label: "วางแผนอยู่", color: "#C98500" },
  running: { label: "กำลังทำ", color: "#0CA30C" },
  waiting_approval: { label: "รอตรวจสอบ", color: "#C98500" },
  completed: { label: "เสร็จแล้ว", color: "#687292" },
  completed_with_errors: {
    label: "เสร็จแล้ว (มีข้อผิดพลาดบางส่วน)",
    color: "#687292",
  },
  failed: { label: "ล้มเหลว", color: "#D03B3B" },
  rejected: { label: "ถูกปฏิเสธ", color: "#D03B3B" },
  cancelled: { label: "ยกเลิกแล้ว", color: "#687292" },
};

// timeZone pinned explicitly -- same hydration-mismatch class as
// AgendaCmoView.tsx's formatScheduledAt (see its comment). Doesn't
// currently trigger a hydration warning here since `campaigns` starts
// null and only ever populates via this component's own client-side
// fetch, but the bug would resurface the moment this data ever becomes
// SSR-provided -- fixing now rather than leaving a latent copy.
function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Bangkok",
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
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [expanded, setExpanded] = useState<number | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setLoadError(false);

      try {
        const response = await fetch(
          `/api/app/marketing/campaigns?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (isCancelled) {
          return;
        }

        if (!response.ok) {
          setLoadError(true);
          return;
        }

        const body = (await response.json()) as { campaigns: Campaign[] };

        if (!isCancelled) {
          setCampaigns(body.campaigns);
        }
      } catch {
        if (!isCancelled) {
          setLoadError(true);
        }
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [tenantId, reloadKey]);

  return (
    <div className="space-y-3">
      {loadError ? (
        <div className="rounded-2xl border border-[#DFE5F3] bg-white px-4 py-6 text-center text-xs text-[#687292]">
          <p>โหลดแคมเปญไม่สำเร็จ ลองใหม่อีกครั้ง</p>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="mt-2 rounded-lg border border-[#DFE5F3] px-3 py-1.5 font-semibold text-[#146BFF]"
          >
            ลองอีกครั้ง
          </button>
        </div>
      ) : campaigns === null ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-[68px] w-full rounded-2xl" />
          ))}
        </div>
      ) : campaigns.length === 0 ? (
        <div className="rounded-2xl border border-[#DFE5F3] bg-white px-4 py-6 text-center text-xs text-[#687292]">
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
              className="rounded-2xl border border-[#DFE5F3] bg-white p-4"
            >
              <button
                type="button"
                onClick={() =>
                  setExpanded(isExpanded ? null : campaign.id)
                }
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-[#101936]">
                    {summarize(campaign.requestText)}
                  </div>
                  <div className="mt-1 text-[11px] text-[#687292]">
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
                  <span className="text-[#687292]" aria-hidden>
                    {isExpanded ? "▾" : "▸"}
                  </span>
                </div>
              </button>

              {isExpanded && (
                <div className="mt-3 space-y-3 border-t border-[#DFE5F3] pt-3 text-xs">
                  <div>
                    <div className="mb-1 font-medium text-[#101936]">
                      คำขอเดิม
                    </div>
                    <p className="whitespace-pre-wrap text-[#101936]">
                      {campaign.requestText}
                    </p>
                  </div>

                  {campaign.managerAnalysis !== null ? (
                    <div>
                      <div className="mb-1 font-medium text-[#101936]">
                        การวิเคราะห์
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-[#F3F6FF] p-2 text-[11px] text-[#101936]">
                        {JSON.stringify(campaign.managerAnalysis, null, 2)}
                      </pre>
                    </div>
                  ) : null}

                  {campaign.finalResult !== null ? (
                    <div>
                      <div className="mb-1 font-medium text-[#101936]">
                        ผลลัพธ์
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-[#F3F6FF] p-2 text-[11px] text-[#101936]">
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
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#CBD3E6] p-3.5 text-center text-sm text-[#687292] opacity-60"
      >
        <span aria-hidden>✦</span>
        ให้ AI ช่วยวางแคมเปญใหม่ (เร็วๆ นี้)
      </button>
    </div>
  );
}
