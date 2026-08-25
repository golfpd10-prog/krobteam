"use client";

import { useCallback, useEffect, useState } from "react";

import StudioAutoEditTab from "@/components/studio/StudioAutoEditTab";
import StudioCreateWizard from "@/components/studio/StudioCreateWizard";
import StudioLibraryTab from "@/components/studio/StudioLibraryTab";
import StudioPostTab from "@/components/studio/StudioPostTab";
import StudioSidebar from "@/components/studio/StudioSidebar";
import StudioStoryTab from "@/components/studio/StudioStoryTab";

// See StudioEntityModal.tsx for the full scoped-palette note. This file
// owns the page-level cream background, the white top bar, and tab chrome;
// each tab's own component owns its card-level styling. No icon library is
// pulled in (the mockup uses lucide-react, not a current dependency of
// this project) -- text/emoji substitutes stand in for icons instead of
// adding a new package for this.

type StudioTab = "chat" | "story" | "auto-edit" | "library" | "post";

const TABS: { key: StudioTab; label: string }[] = [
  { key: "chat", label: "สร้างรูป/วิดีโอ" },
  { key: "story", label: "Story" },
  { key: "auto-edit", label: "ตัดต่ออัตโนมัติ" },
  { key: "library", label: "คลังผลงาน" },
  { key: "post", label: "โพสต์" },
];

// Round 6 (Owner confirmed): removed from the generation screen
// (สร้างรูป/วิดีโอ, key: "chat") --
// the wizard's own Steps 1-2 already have their own character/product
// picker (independent fetch, same API, see StudioCreateWizard.tsx's own
// note), so the docked panel there was a pure visual duplicate, not a
// second source of truth. Kept on คลังผลงาน, where it's the only way to
// browse/add/delete characters and products outside of a generation run.
const TABS_WITH_SIDEBAR = new Set<StudioTab>(["library"]);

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

  const showSidebar = TABS_WITH_SIDEBAR.has(activeTab);

  return (
    <div className="min-h-[calc(100vh-64px)] bg-[#F3F6FF] md:min-h-[calc(100vh-74px)]">
      <div className="flex flex-wrap items-center justify-between gap-y-2 border-b border-[#DFE5F3] bg-white px-4 py-3.5 md:px-[clamp(20px,4vw,54px)]">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-[15px] text-[#146BFF]">✦</span>
            <span className="text-[13.5px] font-semibold text-[#101936]">
              Studio
            </span>
          </div>

          <div className="flex flex-wrap rounded-full bg-[#E8EDFA] p-0.5">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                // color is inline, not a Tailwind text-* class -- see
                // StudioEntityModal.tsx's palette note: globals.css's
                // unlayered `button { color: inherit }` beats any
                // @layer-utilities class on a <button> regardless of
                // specificity.
                className={[
                  "rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors",
                  activeTab === tab.key ? "bg-[#146BFF]" : "",
                ].join(" ")}
                style={{ color: activeTab === tab.key ? "#FFFFFF" : "#687292" }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Real self-service top-up now exists (src/app/app/billing) --
            the src/app/studio-credits Admin-only manual tool from an
            earlier pass is still there as a fallback (e.g. SlipOK down,
            Owner paid by some other means), not replaced by this. */}
        <a
          href="/app/billing"
          className="flex items-center gap-2 rounded-full border border-[#DFE5F3] bg-[#E8EDFA] px-3.5 py-1.5 text-[13px] hover:border-[#C98500]"
        >
          <span className="text-[#C98500]">●</span>
          <span className="font-semibold text-[#101936]">
            {balance === null ? "…" : balance.toLocaleString("th-TH")}
          </span>
          <span className="text-[#687292]">เครดิต</span>
        </a>
      </div>

      <div className="px-4 py-5 md:px-[clamp(20px,4vw,54px)] md:py-6">
        <div className="flex min-w-0 flex-col gap-5 lg:flex-row">
          {showSidebar && <StudioSidebar tenantId={tenantId} />}

          <div className="min-w-0 flex-1">
            {activeTab === "chat" && (
              <StudioCreateWizard
                tenantId={tenantId}
                onAssetCreated={handleAssetCreated}
                balance={balance}
              />
            )}

            {activeTab === "story" && (
              <StudioStoryTab
                tenantId={tenantId}
                onAssetCreated={handleAssetCreated}
                balance={balance}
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
        </div>
      </div>
    </div>
  );
}
