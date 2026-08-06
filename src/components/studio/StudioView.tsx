"use client";

import { useCallback, useEffect, useState } from "react";

import StudioAutoEditTab from "@/components/studio/StudioAutoEditTab";
import StudioChatTab from "@/components/studio/StudioChatTab";
import StudioLibraryTab from "@/components/studio/StudioLibraryTab";
import StudioPostTab from "@/components/studio/StudioPostTab";
import StudioSidebar from "@/components/studio/StudioSidebar";

// See StudioEntityModal.tsx for the full scoped-palette note. This file
// owns the page-level cream background, the white top bar, and tab chrome;
// each tab's own component owns its card-level styling. No icon library is
// pulled in (the mockup uses lucide-react, not a current dependency of
// this project) -- text/emoji substitutes stand in for icons instead of
// adding a new package for this.

type StudioTab = "chat" | "auto-edit" | "library" | "post";

const TABS: { key: StudioTab; label: string }[] = [
  { key: "chat", label: "แชท" },
  { key: "auto-edit", label: "ตัดต่ออัตโนมัติ" },
  { key: "library", label: "คลังผลงาน" },
  { key: "post", label: "โพสต์" },
];

// Per Owner's mockup: the character/product cabinet only makes sense
// alongside generation (แชท) and reviewing what's already been made
// (คลังผลงาน) -- โพสต์ and ตัดต่ออัตโนมัติ don't reference characters/
// products at all, so it'd just be dead chrome there.
const TABS_WITH_SIDEBAR = new Set<StudioTab>(["chat", "library"]);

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
    <div className="-mx-7 -my-6 min-h-[calc(100vh-64px)] bg-[#F5F2EA]">
      <div className="flex items-center justify-between border-b border-[#E4DECC] bg-white px-7 py-3.5">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-[15px] text-[#E85D75]">✦</span>
            <span className="text-[13.5px] font-semibold text-[#1C2027]">
              KrobStudio
            </span>
          </div>

          <div className="flex rounded-full bg-[#F2F0E8] p-0.5">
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
                  activeTab === tab.key ? "bg-[#E85D75]" : "",
                ].join(" ")}
                style={{ color: activeTab === tab.key ? "#FFFFFF" : "#8A8577" }}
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
          className="flex items-center gap-2 rounded-full border border-[#E4DECC] bg-[#F2F0E8] px-3.5 py-1.5 text-[13px] hover:border-[#D4A657]"
        >
          <span className="text-[#D4A657]">●</span>
          <span className="font-semibold text-[#1C2027]">
            {balance === null ? "…" : balance.toLocaleString("th-TH")}
          </span>
          <span className="text-[#8A8577]">เครดิต</span>
        </a>
      </div>

      <div className="px-7 py-6">
        <div className="flex min-w-0 gap-5">
          {showSidebar && <StudioSidebar tenantId={tenantId} />}

          <div className="min-w-0 flex-1">
            {activeTab === "chat" && (
              <StudioChatTab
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
