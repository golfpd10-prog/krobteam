"use client";

import { useState } from "react";

import CommerceOrdersTab from "@/components/commerce/CommerceOrdersTab";
import CommerceProductsTab from "@/components/commerce/CommerceProductsTab";
import CommerceShippingTab from "@/components/commerce/CommerceShippingTab";
import type { CompanyInfo } from "@/lib/owner-tenant";

// Palette re-pointed 2026-08-07 to the new mockup's blue/cyan/purple
// theme -- same arbitrary-hex-class approach as before (this module isn't
// on the owner-*/@theme inline token system), values just updated (see
// globals.css's --color-owner-* token comment for how each role maps).
// No icon library is a project dependency (see StudioView.tsx's note);
// the mockup's lucide-react icons are substituted with text/emoji
// glyphs, same convention as DepartmentTeamList.tsx.

type CommerceTab = "orders" | "products" | "shipping";

const TABS: { key: CommerceTab; label: string; glyph: string }[] = [
  { key: "orders", label: "ออเดอร์", glyph: "🛍️" },
  { key: "products", label: "รายการสินค้า", glyph: "📦" },
  { key: "shipping", label: "ขนส่ง/เอกสาร", glyph: "🚚" },
];

export default function CommerceView({
  tenantId,
  companyInfo,
}: {
  tenantId: number;
  companyInfo: CompanyInfo | null;
}) {
  const [tab, setTab] = useState<CommerceTab>("orders");

  return (
    <div className="min-h-[calc(100vh-64px)] bg-[#F3F6FF] md:min-h-[calc(100vh-74px)]">
      <div className="flex flex-wrap items-center justify-between gap-y-2 border-b border-[#DFE5F3] bg-white px-4 py-4 md:px-[clamp(20px,4vw,54px)]">
        <div>
          <div className="text-[17px] font-semibold text-[#101936]">
            Commerce
          </div>
          <div className="text-xs text-[#687292]">
            รับ-ส่งออเดอร์จากทุกช่องทางในที่เดียว
          </div>
        </div>

        <div className="flex flex-wrap rounded-full bg-[#E8EDFA] p-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              // color is inline, not a Tailwind text-* class -- globals.css's
              // unlayered `button { color: inherit; }` reset beats any
              // @layer-utilities class regardless of specificity, so a
              // Tailwind text-color class here silently loses to the
              // inherited text-owner-ink from layout.tsx's wrapper div (see
              // CommerceView's palette note). Inline style always wins.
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
      </div>

      <div className="px-4 py-5 md:px-[clamp(20px,4vw,54px)] md:py-6">
        {tab === "orders" && <CommerceOrdersTab tenantId={tenantId} />}
        {tab === "products" && <CommerceProductsTab tenantId={tenantId} />}
        {tab === "shipping" && (
          <CommerceShippingTab tenantId={tenantId} companyInfo={companyInfo} />
        )}
      </div>
    </div>
  );
}
