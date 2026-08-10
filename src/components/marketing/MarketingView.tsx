"use client";

import Link from "next/link";
import { useState } from "react";

import MarketingGrowthTeaser from "@/components/marketing/MarketingGrowthTeaser";
import MarketingOverviewTab from "@/components/marketing/MarketingOverviewTab";
import MarketingStrategyTab from "@/components/marketing/MarketingStrategyTab";
import { planIncludesDepartment } from "@/lib/plan-access";

// Palette re-pointed 2026-08-07 to the new mockup's blue/cyan/purple
// theme (see globals.css's --color-owner-* token comment and
// CommerceView.tsx's reskin commit for the role mapping this
// followed). No icon library is pulled in (the mockup uses lucide-react,
// not a dependency of this project -- see StudioView.tsx's note);
// text/glyph substitutes stand in instead.

type MarketingTab = "overview" | "strategy";

const TABS: { key: MarketingTab; label: string; glyph: string }[] = [
  { key: "overview", label: "ภาพรวม/วิเคราะห์", glyph: "▦" },
  { key: "strategy", label: "กลยุทธ์แคมเปญ", glyph: "≡" },
];

export default function MarketingView({
  tenantId,
  plan,
}: {
  tenantId: number;
  plan: string;
}) {
  const [tab, setTab] = useState<MarketingTab>("overview");
  // Owner's decision (2026-08-08): gate by tab, not the whole page --
  // Overview is free on every plan (real follower/post-stat data), only
  // Strategy/Calendar require Growth+. See plan-access.ts's
  // gatedDepartmentForPath comment for the matching proxy.ts/API-level
  // change (campaigns/calendar API routes stay hard-gated as defense in
  // depth; overview's route was opened up to match).
  const hasGrowthAccess = planIncludesDepartment(plan, "marketing");

  return (
    <div className="min-h-[calc(100vh-64px)] bg-[#F3F6FF] md:min-h-[calc(100vh-74px)]">
      <div className="flex flex-wrap items-center justify-between gap-y-2 border-b border-[#DFE5F3] bg-white px-4 py-4 md:px-[clamp(20px,4vw,54px)]">
        <div>
          <div className="text-[17px] font-semibold text-[#101936]">
            Marketing
          </div>
          <div className="text-xs text-[#687292]">ภาพรวมและกลยุทธ์</div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap rounded-full bg-[#E8EDFA] p-1">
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
                  tab === t.key ? "bg-[#146BFF]" : "",
                ].join(" ")}
                style={{ color: tab === t.key ? "#FFFFFF" : "#687292" }}
              >
                <span aria-hidden>{t.glyph}</span>
                {t.label}
              </button>
            ))}
          </div>

          {/* Not a tab anymore -- 2026-08-10 merge decision: the content
              calendar (MarketingCalendarTab.tsx, deleted) moved into
              Agenda CMO as its single home, alongside the future-scheduled
              posts view it already had. This navigates away rather than
              switching local tab state, same styling as the tab buttons
              so it doesn't read as a dead end. */}
          <Link
            href="/app/agenda-cmo"
            className="flex items-center gap-1.5 rounded-full bg-[#E8EDFA] px-4 py-1.5 text-xs font-medium"
            style={{ color: "#687292" }}
          >
            <span aria-hidden>▤</span>
            ปฏิทินคอนเทนต์ (Agenda CMO)
          </Link>
        </div>
      </div>

      <div className="px-4 py-5 md:px-[clamp(20px,4vw,54px)] md:py-6">
        {tab === "overview" && <MarketingOverviewTab tenantId={tenantId} />}

        {tab === "strategy" &&
          (hasGrowthAccess ? (
            <MarketingStrategyTab tenantId={tenantId} />
          ) : (
            <MarketingGrowthTeaser title="เปลี่ยนข้อมูลลูกค้าให้เป็นแคมเปญที่เติบโต" />
          ))}
      </div>
    </div>
  );
}
