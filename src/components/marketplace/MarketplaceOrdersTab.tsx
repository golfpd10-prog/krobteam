"use client";

import { useEffect, useState } from "react";

import {
  ORDER_STATUS_LABEL,
  ORDER_STATUS_VALUES,
  SHOP_PLATFORM_LABEL,
  type Order,
  type OrderSlaSummary,
  type OrderStatus,
} from "@/lib/marketplace-types";

// Palette/fetch conventions match MarketingOverviewTab.tsx/StudioLibraryTab.tsx
// (isCancelled-guarded useEffect fetch, #F5F2EA/#E4DECC/#8A8577/#1C2027/
// #2F7A6E/#D4A657/#E85D75 arbitrary-value classes) -- see MarketplaceView.tsx's
// palette note.

const ORDER_STATUS_STYLE: Record<
  OrderStatus,
  { bg: string; text: string; dot: string }
> = {
  to_print: { bg: "bg-[#FBF0DC]", text: "text-[#8A6A1F]", dot: "bg-[#D4A657]" },
  awaiting_pickup: {
    bg: "bg-[#FBF0DC]",
    text: "text-[#8A6A1F]",
    dot: "bg-[#D4A657]",
  },
  in_transit: { bg: "bg-[#E4F0EE]", text: "text-[#1F5850]", dot: "bg-[#2F7A6E]" },
  delivered: { bg: "bg-[#E4F0EE]", text: "text-[#1F5850]", dot: "bg-[#2F7A6E]" },
  completed: { bg: "bg-[#E4F0EE]", text: "text-[#1F5850]", dot: "bg-[#2F7A6E]" },
  failed: { bg: "bg-[#FBE7EA]", text: "text-[#9C3347]", dot: "bg-[#E85D75]" },
  unpaid: { bg: "bg-[#FBE7EA]", text: "text-[#9C3347]", dot: "bg-[#E85D75]" },
  paused: { bg: "bg-[#F2F0E8]", text: "text-[#8A8577]", dot: "bg-[#8A8577]" },
  cancelled: { bg: "bg-[#F2F0E8]", text: "text-[#8A8577]", dot: "bg-[#8A8577]" },
  returned: { bg: "bg-[#FBE7EA]", text: "text-[#9C3347]", dot: "bg-[#E85D75]" },
};

function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const style = ORDER_STATUS_STYLE[status];

  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold",
        style.bg,
        style.text,
      ].join(" ")}
    >
      <span className={["h-1.5 w-1.5 rounded-full", style.dot].join(" ")} />
      {ORDER_STATUS_LABEL[status]}
    </span>
  );
}

const SLA_CARDS: {
  key: keyof OrderSlaSummary;
  label: string;
  glyph: string;
}[] = [
  { key: "due24h", label: "รอจัดส่งใน 24 ชม.", glyph: "⏱️" },
  { key: "overdue", label: "เกินกำหนดจัดส่ง", glyph: "⚠️" },
  { key: "shipIssue", label: "ปัญหาจัดส่ง", glyph: "❗" },
  { key: "returns", label: "ตีกลับ", glyph: "↩️" },
];

function formatBaht(amount: number): string {
  return `${amount.toLocaleString("th-TH")} บาท`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MarketplaceOrdersTab({
  tenantId,
}: {
  tenantId: number;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [slaSummary, setSlaSummary] = useState<OrderSlaSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">(
    "all",
  );
  const [isLoading, setIsLoading] = useState(true);
  const [updatingOrderId, setUpdatingOrderId] = useState<number | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setIsLoading(true);

      try {
        const statusParam =
          statusFilter === "all" ? "" : `&status=${statusFilter}`;

        const [ordersResponse, slaResponse] = await Promise.all([
          fetch(
            `/api/app/marketplace/orders?tenantId=${tenantId}${statusParam}`,
            { cache: "no-store" },
          ),
          fetch(`/api/app/marketplace/orders/sla-summary?tenantId=${tenantId}`, {
            cache: "no-store",
          }),
        ]);

        if (isCancelled) {
          return;
        }

        if (ordersResponse.ok) {
          const body = (await ordersResponse.json()) as { orders: Order[] };

          if (!isCancelled) {
            setOrders(body.orders);
          }
        }

        if (slaResponse.ok) {
          const body = (await slaResponse.json()) as {
            summary: OrderSlaSummary;
          };

          if (!isCancelled) {
            setSlaSummary(body.summary);
          }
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
  }, [tenantId, statusFilter]);

  async function handleStatusChange(orderId: number, status: OrderStatus) {
    setUpdatingOrderId(orderId);

    try {
      const response = await fetch(`/api/app/marketplace/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });

      if (!response.ok) {
        return;
      }

      const body = (await response.json()) as { order: Order | null };

      if (body.order) {
        setOrders((prev) =>
          prev.map((order) => (order.id === orderId ? body.order! : order)),
        );
      }
    } finally {
      setUpdatingOrderId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {SLA_CARDS.map((card) => (
          <div
            key={card.key}
            className="rounded-2xl border border-[#E4DECC] bg-white p-4"
          >
            <div className="mb-1 text-xs text-[#8A8577]">
              <span aria-hidden>{card.glyph}</span> {card.label}
            </div>
            <div
              className="text-xl font-semibold text-[#1C2027]"
              style={{ fontFamily: "monospace" }}
            >
              {slaSummary === null ? "…" : slaSummary[card.key]}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <select
          value={statusFilter}
          onChange={(event) =>
            setStatusFilter(event.target.value as OrderStatus | "all")
          }
          className="rounded-full border border-[#E4DECC] bg-white px-3 py-1.5 text-xs font-medium text-[#1C2027] outline-none"
        >
          <option value="all">ทุกสถานะ</option>
          {ORDER_STATUS_VALUES.map((status) => (
            <option key={status} value={status}>
              {ORDER_STATUS_LABEL[status]}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-2xl border border-[#E4DECC] bg-white">
        {isLoading && (
          <p className="p-4 text-xs text-[#8A8577]">กำลังโหลด…</p>
        )}

        {!isLoading && orders.length === 0 && (
          <p className="p-4 text-xs text-[#8A8577]">ยังไม่มีออเดอร์</p>
        )}

        {!isLoading &&
          orders.map((order) => (
            <div
              key={order.id}
              className="flex flex-wrap items-center gap-3 border-b border-[#E4DECC] px-4 py-3 last:border-b-0"
            >
              <div className="min-w-[160px] flex-1">
                <div className="flex items-center gap-1.5 text-sm font-medium text-[#1C2027]">
                  {order.customerName ?? "ลูกค้าไม่ระบุชื่อ"}
                  {order.isNewCustomer && (
                    <span className="rounded-full bg-[#E4F0EE] px-1.5 py-0.5 text-[10px] font-bold text-[#1F5850]">
                      ลูกค้าใหม่
                    </span>
                  )}
                </div>
                <div className="text-xs text-[#8A8577]">
                  {SHOP_PLATFORM_LABEL[order.shopPlatform]} · {order.shopName}
                  {order.externalOrderId && ` · #${order.externalOrderId}`}
                </div>
              </div>

              <div className="min-w-[140px] text-xs text-[#52514E]">
                {order.items.map((item, index) => (
                  <div key={index}>
                    {item.name}
                    {item.variantLabel && ` (${item.variantLabel})`} ×{" "}
                    {item.quantity}
                  </div>
                ))}
              </div>

              <div
                className="min-w-[80px] text-sm font-semibold text-[#1C2027]"
                style={{ fontFamily: "monospace" }}
              >
                {formatBaht(order.totalAmount)}
              </div>

              <div className="min-w-[110px] text-xs text-[#8A8577]">
                {order.courier ?? "—"}
                {order.trackingNumber && (
                  <div style={{ fontFamily: "monospace" }}>
                    {order.trackingNumber}
                  </div>
                )}
              </div>

              <div className="min-w-[90px] text-xs text-[#8A8577]">
                {formatDate(order.createdAt)}
              </div>

              <OrderStatusBadge status={order.status} />

              <select
                value={order.status}
                disabled={updatingOrderId === order.id}
                onChange={(event) =>
                  handleStatusChange(
                    order.id,
                    event.target.value as OrderStatus,
                  )
                }
                className="rounded-full border border-[#E4DECC] bg-white px-2 py-1 text-[11px] font-medium text-[#1C2027] outline-none disabled:opacity-50"
              >
                {ORDER_STATUS_VALUES.map((status) => (
                  <option key={status} value={status}>
                    {ORDER_STATUS_LABEL[status]}
                  </option>
                ))}
              </select>
            </div>
          ))}
      </div>
    </div>
  );
}
