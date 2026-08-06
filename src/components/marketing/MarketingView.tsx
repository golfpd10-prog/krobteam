"use client";

import { useState } from "react";

import MarketingCalendarTab from "@/components/marketing/MarketingCalendarTab";
import MarketingOverviewTab from "@/components/marketing/MarketingOverviewTab";
import MarketingStrategyTab from "@/components/marketing/MarketingStrategyTab";

// Palette matches marketing-subdomain-mockup.jsx exactly (same values
// already used across src/components/billing/* and src/components/studio/*
// -- see StudioEntityModal.tsx's palette note). No icon library is pulled
// in (the mockup uses lucide-react, not a dependency of this project --
// see StudioView.tsx's note); text/glyph substitutes stand in instead.

type MarketingTab = "overview" | "strategy" | "calendar";

const TABS: { key: MarketingTab; label: string; glyph: string }[] = [
  { key: "overview", label: "ภาพรวม/วิเคราะห์", glyph: "▦" },
  { key: "strategy", label: "กลยุทธ์แคมเปญ", glyph: "≡" },
  { key: "calendar", label: "ปฏิทินคอนเทนต์", glyph: "▤" },
];

export default function MarketingView({ tenantId }: { tenantId: number }) {
  const [tab, setTab] = useState<MarketingTab>("overview");

  return (
    <div className="-mx-7 -my-6 min-h-[calc(100vh-64px)] bg-[#F5F2EA]">
      <div className="flex items-center justify-between border-b border-[#E4DECC] bg-white px-7 py-4">
        <div>
          <div className="text-[17px] font-semibold text-[#1C2027]">
            Marketing
          </div>
          <div className="text-xs text-[#8A8577]">
            ภาพรวม กลยุทธ์ และปฏิทินคอนเทนต์
          </div>
        </div>

        <div className="flex rounded-full bg-[#F2F0E8] p-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              // color is inline, not a Tailwind text-* class -- see
              // StudioEntityModal.tsx's palette note: globals.css's
              // unlayered `button { color: inherit }` beats any
              // @layer-utilities class on a <button> regardless of
              // specificity.
              className={[
                "flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                tab === t.key ? "bg-[#E85D75]" : "",
              ].join(" ")}
              style={{ color: tab === t.key ? "#FFFFFF" : "#8A8577" }}
            >
              <span aria-hidden>{t.glyph}</span>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-7">
        {tab === "overview" && <MarketingOverviewTab tenantId={tenantId} />}
        {tab === "strategy" && <MarketingStrategyTab tenantId={tenantId} />}
        {tab === "calendar" && <MarketingCalendarTab tenantId={tenantId} />}
      </div>
    </div>
  );
}
