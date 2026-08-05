"use client";

import { useEffect, useState } from "react";

import { SHOP_PLATFORM_LABEL, type Order } from "@/lib/marketplace-types";

// UI-only stub (2026-08-05): shows the real orders that need a shipping
// label, but "พิมพ์ใบจัดส่ง"/QR/barcode generation itself isn't built --
// @react-pdf/renderer, bwip-js, and qrcode were added as dependencies plus
// Thai fonts committed to src/lib/pdf/fonts/ (see 56287ee), but no route or
// lib ever calls them. Buttons here are disabled and labeled honestly
// rather than pretending the feature exists (see Owner's plan-based
// upgrade-required convention -- don't overclaim what's actually built).
const NEEDS_ACTION_STATUSES: Order["status"][] = ["to_print", "awaiting_pickup"];

export default function MarketplaceShippingTab({
  tenantId,
}: {
  tenantId: number;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setIsLoading(true);

      try {
        const response = await fetch(
          `/api/app/marketplace/orders?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as { orders: Order[] };

        if (!isCancelled) {
          setOrders(
            body.orders.filter((order) =>
              NEEDS_ACTION_STATUSES.includes(order.status),
            ),
          );
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-dashed border-[#D8D2BE] bg-white p-4 text-xs text-[#8A8577]">
        ระบบพิมพ์ใบจัดส่ง/QR/บาร์โค้ดอัตโนมัติยังอยู่ระหว่างพัฒนา —
        รายการด้านล่างคือออเดอร์ที่รอดำเนินการจัดส่งจริงจากระบบ
        แต่ยังต้องพิมพ์เอกสารด้วยช่องทางอื่นไปก่อน
      </div>

      <div className="rounded-2xl border border-[#E4DECC] bg-white">
        {isLoading && (
          <p className="p-4 text-xs text-[#8A8577]">กำลังโหลด…</p>
        )}

        {!isLoading && orders.length === 0 && (
          <p className="p-4 text-xs text-[#8A8577]">
            ไม่มีออเดอร์ที่รอจัดส่ง
          </p>
        )}

        {!isLoading &&
          orders.map((order) => (
            <div
              key={order.id}
              className="flex flex-wrap items-center gap-3 border-b border-[#E4DECC] px-4 py-3 last:border-b-0"
            >
              <div className="min-w-[160px] flex-1">
                <div className="text-sm font-medium text-[#1C2027]">
                  {order.customerName ?? "ลูกค้าไม่ระบุชื่อ"}
                </div>
                <div className="text-xs text-[#8A8577]">
                  {SHOP_PLATFORM_LABEL[order.shopPlatform]} · {order.shopName}
                  {order.externalOrderId && ` · #${order.externalOrderId}`}
                </div>
              </div>

              <div className="min-w-[100px] text-xs text-[#8A8577]">
                {order.courier ?? "ยังไม่ระบุขนส่ง"}
              </div>

              {/* color is inline -- see MarketplaceView.tsx's tab-button
                  comment: globals.css's unlayered `button { color: inherit }`
                  reset beats any Tailwind text-* class on a <button>. */}
              <button
                type="button"
                disabled
                title="ฟีเจอร์นี้ยังไม่เปิดใช้งาน"
                className="cursor-not-allowed rounded-full border border-[#E4DECC] px-3 py-1.5 text-xs font-medium opacity-60"
                style={{ color: "#8A8577" }}
              >
                พิมพ์ใบจัดส่ง (เร็วๆ นี้)
              </button>

              <button
                type="button"
                disabled
                title="ฟีเจอร์นี้ยังไม่เปิดใช้งาน"
                className="cursor-not-allowed rounded-full border border-[#E4DECC] px-3 py-1.5 text-xs font-medium opacity-60"
                style={{ color: "#8A8577" }}
              >
                สร้าง QR/บาร์โค้ด (เร็วๆ นี้)
              </button>
            </div>
          ))}
      </div>
    </div>
  );
}
