"use client";

import { useEffect, useState } from "react";

import Skeleton from "@/components/ui/Skeleton";

type AccountStats = {
  id: number;
  pageName: string;
  platform: string;
  fanCount: number | null;
  followersCount: number | null;
};

type JobStats = {
  total: number;
  posted: number;
  failed: number;
  pending: number;
  successRate: number | null;
};

type OverviewData = {
  accounts: AccountStats[];
  jobStats: JobStats;
  engagementHistoryAvailable: boolean;
  topPostAvailable: boolean;
};

export default function MarketingOverviewTab({
  tenantId,
}: {
  tenantId: number;
}) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setLoading(true);

      try {
        const response = await fetch(
          `/api/app/marketing/overview?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as OverviewData;

        if (!isCancelled) {
          setData(body);
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [tenantId, reloadKey]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-[120px] w-full rounded-2xl" />
          <Skeleton className="h-[120px] w-full rounded-2xl" />
        </div>
        <Skeleton className="h-[100px] w-full rounded-2xl" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="text-xs text-[#687292]">
        <p>โหลดข้อมูลไม่สำเร็จ</p>
        <button
          type="button"
          onClick={() => setReloadKey((key) => key + 1)}
          className="mt-2 rounded-lg border border-[#DFE5F3] px-3 py-1.5 font-semibold text-[#146BFF]"
        >
          ลองอีกครั้ง
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-[#DFE5F3] bg-white p-4">
          <div className="mb-3 text-sm font-medium text-[#101936]">
            ผู้ติดตาม
          </div>
          {data.accounts.length === 0 ? (
            <div className="text-xs text-[#687292]">
              ยังไม่มี Facebook Page ที่เชื่อมต่อ
            </div>
          ) : (
            <div className="space-y-2">
              {data.accounts.map((account) => {
                const count =
                  account.followersCount ?? account.fanCount ?? null;

                return (
                  <div
                    key={account.id}
                    className="flex items-center justify-between text-xs"
                  >
                    <span className="text-[#101936]">
                      {account.pageName}
                    </span>
                    <span
                      className="font-semibold text-[#101936]"
                      style={{ fontFamily: "monospace" }}
                    >
                      {count === null
                        ? "ไม่ทราบ"
                        : count.toLocaleString("th-TH")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#DFE5F3] bg-white p-4">
          <div className="mb-3 text-sm font-medium text-[#101936]">
            สถิติการโพสต์
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <div className="text-[#687292]">โพสต์ทั้งหมด</div>
              <div
                className="text-base font-semibold text-[#101936]"
                style={{ fontFamily: "monospace" }}
              >
                {data.jobStats.total}
              </div>
            </div>
            <div>
              <div className="text-[#687292]">สำเร็จ</div>
              <div
                className="text-base font-semibold text-[#0CA30C]"
                style={{ fontFamily: "monospace" }}
              >
                {data.jobStats.posted}
              </div>
            </div>
            <div>
              <div className="text-[#687292]">ล้มเหลว</div>
              <div
                className="text-base font-semibold text-[#D03B3B]"
                style={{ fontFamily: "monospace" }}
              >
                {data.jobStats.failed}
              </div>
            </div>
            <div>
              <div className="text-[#687292]">อัตราสำเร็จ</div>
              <div
                className="text-base font-semibold text-[#101936]"
                style={{ fontFamily: "monospace" }}
              >
                {data.jobStats.successRate === null
                  ? "—"
                  : data.jobStats.total < 5
                    ? `${data.jobStats.posted}/${data.jobStats.total} สำเร็จ`
                    : `${Math.round(data.jobStats.successRate * 100)}%`}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#DFE5F3] bg-white p-4">
        <div className="mb-4 flex items-center gap-1.5">
          <span className="text-[#0CA30C]" aria-hidden>
            ▦
          </span>
          <span className="text-sm font-medium text-[#101936]">
            เอนเกจเมนต์ 7 วันล่าสุด
          </span>
        </div>
        <div className="rounded-xl border border-dashed border-[#CBD3E6] px-4 py-6 text-center text-xs text-[#687292]">
          ยังไม่มีข้อมูล engagement — ต้องเชื่อม Facebook Insights API เพิ่ม
        </div>
      </div>

      <div className="rounded-2xl border border-[#DFE5F3] bg-white p-4">
        <div className="mb-3 flex items-center gap-1.5">
          <span className="text-[#C98500]" aria-hidden>
            ★
          </span>
          <span className="text-sm font-medium text-[#101936]">
            โพสต์ที่เอนเกจเมนต์สูงสุด
          </span>
        </div>
        <div className="rounded-xl border border-dashed border-[#CBD3E6] px-4 py-6 text-center text-xs text-[#687292]">
          ยังไม่มีข้อมูล — ต้องเชื่อม Facebook Insights API เพิ่ม
        </div>
      </div>
    </div>
  );
}
