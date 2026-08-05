"use client";

import { useState } from "react";

import MarketplaceOrdersTab from "@/components/marketplace/MarketplaceOrdersTab";
import MarketplaceProductsTab from "@/components/marketplace/MarketplaceProductsTab";
import MarketplaceShippingTab from "@/components/marketplace/MarketplaceShippingTab";

// Palette matches marketplace-mockup.jsx exactly (same INK/PAPER/TEAL/
// GOLD/MUTED/ROSE values already used across Billing/Studio/Marketing --
// see StudioEntityModal.tsx's palette note). No icon library is a project
// dependency (see StudioView.tsx's note); the mockup's lucide-react icons
// are substituted with text/emoji glyphs, same convention as
// DepartmentTeamList.tsx.

type MarketplaceTab = "orders" | "products" | "shipping";

const TABS: { key: MarketplaceTab; label: string; glyph: string }[] = [
  { key: "orders", label: "ออเดอร์", glyph: "🛍️" },
  { key: "products", label: "รายการสินค้า", glyph: "📦" },
  { key: "shipping", label: "ขนส่ง/เอกสาร", glyph: "🚚" },
];

export default function MarketplaceView({ tenantId }: { tenantId: number }) {
  const [tab, setTab] = useState<MarketplaceTab>("orders");

  return (
    <div className="-mx-7 -my-6 min-h-[calc(100vh-64px)] bg-[#F5F2EA]">
      <div className="flex items-center justify-between border-b border-[#E4DECC] bg-white px-7 py-4">
        <div>
          <div className="text-[17px] font-semibold text-[#1C2027]">
            KrobMarketplace
          </div>
          <div className="text-xs text-[#8A8577]">
            รับ-ส่งออเดอร์จากทุกช่องทางในที่เดียว
          </div>
        </div>

        <div className="flex rounded-full bg-[#F2F0E8] p-1">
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
              // MarketplaceView's palette note). Inline style always wins.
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

      <div className="p-6">
        {tab === "orders" && <MarketplaceOrdersTab tenantId={tenantId} />}
        {tab === "products" && <MarketplaceProductsTab tenantId={tenantId} />}
        {tab === "shipping" && <MarketplaceShippingTab tenantId={tenantId} />}
      </div>
    </div>
  );
}
