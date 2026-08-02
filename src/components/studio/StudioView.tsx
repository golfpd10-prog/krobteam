"use client";

import { useCallback, useEffect, useState } from "react";

import StudioAutoEditTab from "@/components/studio/StudioAutoEditTab";
import StudioChatTab from "@/components/studio/StudioChatTab";
import StudioLibraryTab from "@/components/studio/StudioLibraryTab";
import StudioPostTab from "@/components/studio/StudioPostTab";
import StudioSidebar from "@/components/studio/StudioSidebar";

type StudioTab = "chat" | "auto-edit" | "library" | "post";

const TABS: { key: StudioTab; label: string }[] = [
  { key: "chat", label: "แชท" },
  { key: "auto-edit", label: "ตัดต่ออัตโนมัติ" },
  { key: "library", label: "คลังผลงาน" },
  { key: "post", label: "โพสต์" },
];

export default function StudioView({ tenantId }: { tenantId: number }) {
  const [activeTab, setActiveTab] = useState<StudioTab>("chat");
  const [balance, setBalance] = useState<number | null>(null);
  const [libraryRefreshKey, setLibraryRefreshKey] = useState(0);

  const refreshBalance = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/app/studio/credits?tenantId=${tenantId}`,
        { cache: "no-store" },
      );

      if (!response.ok) {
        return;
      }

      const body = (await response.json()) as { balance: number };
      setBalance(body.balance);
    } catch {
      // Balance display is a convenience -- a failed fetch just leaves the
      // last known value (or the loading dash) on screen.
    }
  }, [tenantId]);

  useEffect(() => {
    let isCancelled = false;

    async function loadInitialBalance() {
      try {
        const response = await fetch(
          `/api/app/studio/credits?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as { balance: number };

        if (!isCancelled) {
          setBalance(body.balance);
        }
      } catch {
        // Balance display is a convenience -- a failed fetch just leaves
        // the loading dash on screen.
      }
    }

    void loadInitialBalance();

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  const handleAssetCreated = useCallback(() => {
    void refreshBalance();
    setLibraryRefreshKey((current) => current + 1);
  }, [refreshBalance]);

  return (
    <div>
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-[19px] font-bold text-owner-ink">
            KrobStudio
          </h1>
          <p className="mt-0.5 text-[12.5px] text-owner-ink-2">
            สร้างภาพและวิดีโอสำหรับโซเชียลมีเดียด้วย AI
          </p>
        </div>

        <div className="rounded-[12px] border border-owner-border bg-owner-surface px-4 py-2.5 text-right">
          <div className="text-[11px] text-owner-ink-2">เครดิตคงเหลือ</div>
          <div className="text-[18px] font-bold text-owner-ink">
            {balance === null ? "…" : balance.toLocaleString("th-TH")}
          </div>
        </div>
      </div>

      <div className="mb-5 flex gap-1.5 border-b border-owner-border">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={[
              "rounded-t-[10px] px-4 py-2.5 text-[13.5px] font-semibold",
              activeTab === tab.key
                ? "border-b-2 border-owner-brand text-owner-brand"
                : "text-owner-ink-2 hover:text-owner-ink",
            ].join(" ")}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex min-w-0 gap-5">
        <div className="min-w-0 flex-1">
          {activeTab === "chat" && (
            <StudioChatTab
              tenantId={tenantId}
              onAssetCreated={handleAssetCreated}
            />
          )}

          {activeTab === "auto-edit" && <StudioAutoEditTab />}

          {activeTab === "library" && (
            <StudioLibraryTab
              tenantId={tenantId}
              refreshKey={libraryRefreshKey}
            />
          )}

          {activeTab === "post" && <StudioPostTab tenantId={tenantId} />}
        </div>

        <StudioSidebar tenantId={tenantId} />
      </div>
    </div>
  );
}
