"use client";

import { Fragment, useEffect, useState } from "react";

import Skeleton from "@/components/ui/Skeleton";
import {
  DOC_TYPE_LABEL,
  DOC_TYPE_VALUES,
  ORDER_STATUS_LABEL,
  ORDER_STATUS_VALUES,
  SHOP_PLATFORM_LABEL,
  type ConnectedShop,
  type DocType,
  type Order,
  type OrderSlaSummary,
  type OrderStatus,
  type ShopPlatform,
} from "@/lib/commerce-types";

// Palette/fetch conventions match MarketingOverviewTab.tsx/StudioLibraryTab.tsx
// (isCancelled-guarded useEffect fetch, #F3F6FF/#DFE5F3/#687292/#101936/
// #0CA30C/#C98500/#146BFF arbitrary-value classes) -- see CommerceView.tsx's
// palette note.

const ORDER_STATUS_STYLE: Record<
  OrderStatus,
  { bg: string; text: string; dot: string }
> = {
  to_print: { bg: "bg-[#FFF4DD]", text: "text-[#C98500]", dot: "bg-[#C98500]" },
  awaiting_pickup: {
    bg: "bg-[#FFF4DD]",
    text: "text-[#C98500]",
    dot: "bg-[#C98500]",
  },
  in_transit: { bg: "bg-[#E7F7E6]", text: "text-[#0CA30C]", dot: "bg-[#0CA30C]" },
  delivered: { bg: "bg-[#E7F7E6]", text: "text-[#0CA30C]", dot: "bg-[#0CA30C]" },
  completed: { bg: "bg-[#E7F7E6]", text: "text-[#0CA30C]", dot: "bg-[#0CA30C]" },
  failed: { bg: "bg-[#FBE7E7]", text: "text-[#D03B3B]", dot: "bg-[#D03B3B]" },
  unpaid: { bg: "bg-[#FBE7E7]", text: "text-[#D03B3B]", dot: "bg-[#D03B3B]" },
  paused: { bg: "bg-[#E8EDFA]", text: "text-[#687292]", dot: "bg-[#687292]" },
  cancelled: { bg: "bg-[#E8EDFA]", text: "text-[#687292]", dot: "bg-[#687292]" },
  returned: { bg: "bg-[#FBE7E7]", text: "text-[#D03B3B]", dot: "bg-[#D03B3B]" },
};

// Matches the mockup's CHANNEL_LOGO/COURIER_LOGO -- real brand colors, per
// platform (fixed 3-value enum, see ShopPlatform) and per known courier
// (courier is free text in the schema, not an enum -- getCourierLogo falls
// back to a generic badge for any string not in this fixed list rather
// than guessing a brand color for it).
const PLATFORM_LOGO: Record<ShopPlatform, { abbr: string; bg: string }> = {
  shopee: { abbr: "S", bg: "#EE4D2D" },
  lazada: { abbr: "L", bg: "#0F146D" },
  manual: { abbr: "+", bg: "#687292" },
};

const COURIER_LOGO: Record<string, { abbr: string; bg: string }> = {
  "Flash Express": { abbr: "F", bg: "#EE3B24" },
  "Kerry Express": { abbr: "K", bg: "#7A1F3D" },
  "Lalamove (ส่งเอง)": { abbr: "L", bg: "#F5A623" },
};

function getCourierLogo(courier: string): { abbr: string; bg: string } {
  return (
    COURIER_LOGO[courier] ?? {
      abbr: courier.trim().charAt(0).toUpperCase() || "?",
      bg: "#687292",
    }
  );
}

// WCAG relative-luminance contrast, not a fixed white-on-brand-color
// assumption -- checked empirically (2026-08-05) and some real brand colors
// here (Lalamove's orange #F5A623 vs white: 2.03:1, fails even large-text
// AA) don't have enough contrast with white text. Picking whichever of
// white/ink has the higher contrast against each bg fixes every current
// color and any future courier added to COURIER_LOGO or its fallback,
// without hand-tuning exceptions per color.
function relativeLuminance(hex: string): number {
  const channels = [0, 2, 4]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));

  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(hexA: string, hexB: string): number {
  const [lighter, darker] = [relativeLuminance(hexA), relativeLuminance(hexB)].sort(
    (a, b) => b - a,
  );

  return (lighter + 0.05) / (darker + 0.05);
}

function pickTextColor(bgHex: string): string {
  const bg = bgHex.replace("#", "");
  const white = "FFFFFF";
  const ink = "1C2027";

  return contrastRatio(bg, white) >= contrastRatio(bg, ink) ? "#FFFFFF" : "#101936";
}

// <div>, not <button> -- unaffected by globals.css's `button { color:
// inherit }` (see StudioEntityModal.tsx's palette note), but color is kept
// inline anyway since it's a per-instance computed value, not a fixed class.
function LogoBadge({
  abbr,
  bg,
  size = 26,
}: {
  abbr: string;
  bg: string;
  size?: number;
}) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-md font-semibold"
      style={{
        width: size,
        height: size,
        background: bg,
        color: pickTextColor(bg),
        fontSize: Math.round(size * 0.42),
      }}
    >
      {abbr}
    </div>
  );
}

const DOC_TYPE_ABBR: Record<DocType, string> = {
  label: "L",
  picking: "P",
  delivery: "D",
  receipt: "R",
};

// UI stub -- orders.docs_issued (20260805 migration) exists so this has
// real state to render against, but nothing writes to it yet (no document
// generation exists, see CommerceShippingTab.tsx's note). Clicking a
// badge opens the panel; "issue"/"download"/"reprint" inside it are all
// disabled stubs, same convention as CommerceShippingTab.tsx's disabled
// buttons -- never claim a capability that isn't built.
//
// Reuses LogoBadge (background-color, not text color) rather than a
// colored emoji glyph -- CSS `color` doesn't reliably restyle color-emoji
// glyphs across browsers/fonts, so an emoji-based issued/not-issued
// indicator could silently render the same regardless of state. A
// background-colored badge doesn't have that failure mode.
function DocumentIcons({
  order,
  isPanelOpen,
  onToggle,
}: {
  order: Order;
  isPanelOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex items-center gap-1"
    >
      {DOC_TYPE_VALUES.map((docType) => {
        const issued = order.docsIssued.includes(docType);

        return (
          <span
            key={docType}
            title={`${DOC_TYPE_LABEL[docType]}${issued ? " (ออกแล้ว)" : " (ยังไม่ออก)"}`}
          >
            <LogoBadge
              abbr={DOC_TYPE_ABBR[docType]}
              bg={issued ? "#0CA30C" : "#CBD3E6"}
              size={18}
            />
          </span>
        );
      })}

      {isPanelOpen && (
        <span className="ml-1 text-[10px] text-[#687292]">▲</span>
      )}
    </button>
  );
}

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

// Statuses still awaiting a shipping action -- same set getOrderSlaSummary
// (commerce.ts) treats as "unshipped" for its due24h/overdue cards. The
// due-date filter below reuses that exact definition so its buckets agree
// with the SLA cards above the table instead of inventing a second notion
// of "due".
const UNSHIPPED_STATUSES: OrderStatus[] = ["to_print", "awaiting_pickup"];

type DueBucket = "all" | "today" | "24h" | "overdue";

const DUE_BUCKET_LABEL: Record<DueBucket, string> = {
  all: "ทั้งหมด",
  today: "ภายในวันนี้",
  "24h": "ภายใน 24 ชม.",
  overdue: "เกินกำหนด",
};

// No due-date/SLA-deadline column exists (see OrderSlaSummary's comment in
// commerce-types.ts) -- "due" here is derived the same honest way the
// SLA cards are: only unshipped orders can be "due" at all. "today" is
// calendar-day (createdAt falls on today's date), "24h" is a rolling
// window from now, "overdue" mirrors getOrderSlaSummary's overdue bucket
// exactly (unshipped + created more than 24h ago).
function matchesDueBucket(order: Order, bucket: DueBucket): boolean {
  if (bucket === "all") {
    return true;
  }

  if (!UNSHIPPED_STATUSES.includes(order.status)) {
    return false;
  }

  const createdAt = new Date(order.createdAt);
  const now = new Date();

  if (bucket === "today") {
    return createdAt.toDateString() === now.toDateString();
  }

  const hoursSinceCreated =
    (now.getTime() - createdAt.getTime()) / (1000 * 60 * 60);

  if (bucket === "24h") {
    return hoursSinceCreated <= 24;
  }

  return hoursSinceCreated > 24;
}

// No payment-method/payment-status column exists separately from
// orders.status -- "unpaid" is already one of the 10 status values (see
// OrderStatus in commerce-types.ts). This filter is a shortcut onto
// that same field, not a second source of truth.
type PaymentFilter = "all" | "unpaid";

export default function CommerceOrdersTab({
  tenantId,
}: {
  tenantId: number;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [slaSummary, setSlaSummary] = useState<OrderSlaSummary | null>(null);
  const [shops, setShops] = useState<ConnectedShop[]>([]);
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">(
    "all",
  );
  const [shopFilter, setShopFilter] = useState<number | "all">("all");
  const [search, setSearch] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [updatingOrderId, setUpdatingOrderId] = useState<number | null>(null);
  const [docPanelForOrderId, setDocPanelForOrderId] = useState<number | null>(
    null,
  );
  const [actionsMenuForOrderId, setActionsMenuForOrderId] = useState<
    number | null
  >(null);
  const [notePanelForOrderId, setNotePanelForOrderId] = useState<
    number | null
  >(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [isSavingNote, setIsSavingNote] = useState(false);

  const [isFilterPanelOpen, setIsFilterPanelOpen] = useState(false);
  const [channelFilter, setChannelFilter] = useState<ShopPlatform | "all">(
    "all",
  );
  const [carrierFilter, setCarrierFilter] = useState<string | "all">("all");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("all");
  const [orderDateFilter, setOrderDateFilter] = useState("");
  const [dueFilter, setDueFilter] = useState<DueBucket>("all");

  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([]);
  const [isBulkActionRunning, setIsBulkActionRunning] = useState(false);

  // Clears whenever any tab/shop/search/advanced filter changes -- a
  // selection made under one set of filters shouldn't silently carry over
  // and apply to a different, now-hidden set of orders.
  useEffect(() => {
    setSelectedOrderIds([]);
  }, [
    statusFilter,
    shopFilter,
    search,
    channelFilter,
    carrierFilter,
    paymentFilter,
    orderDateFilter,
    dueFilter,
  ]);

  function clearAdvancedFilters() {
    setChannelFilter("all");
    setCarrierFilter("all");
    setPaymentFilter("all");
    setOrderDateFilter("");
    setDueFilter("all");
  }

  // Shop list is independent of the order filters -- fetched once per
  // tenant, not refetched on every statusFilter/shopFilter change.
  useEffect(() => {
    let isCancelled = false;

    async function loadShops() {
      try {
        const response = await fetch(
          `/api/app/commerce/shops?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as { shops: ConnectedShop[] };

        if (!isCancelled) {
          setShops(body.shops);
        }
      } catch {
        // Shop filter list is secondary to the order list below -- a
        // failure here just leaves the filter empty, not worth its own
        // error UI (the order list's own load() surfaces the real error).
      }
    }

    void loadShops();

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setIsLoading(true);
      setLoadError(false);

      try {
        const statusParam =
          statusFilter === "all" ? "" : `&status=${statusFilter}`;
        const shopParam = shopFilter === "all" ? "" : `&shopId=${shopFilter}`;

        const [ordersResponse, slaResponse] = await Promise.all([
          fetch(
            `/api/app/commerce/orders?tenantId=${tenantId}${statusParam}${shopParam}`,
            { cache: "no-store" },
          ),
          fetch(`/api/app/commerce/orders/sla-summary?tenantId=${tenantId}`, {
            cache: "no-store",
          }),
        ]);

        if (isCancelled) {
          return;
        }

        if (!ordersResponse.ok) {
          setLoadError(true);
          return;
        }

        const body = (await ordersResponse.json()) as { orders: Order[] };

        if (!isCancelled) {
          setOrders(body.orders);
        }

        if (slaResponse.ok) {
          const slaBody = (await slaResponse.json()) as {
            summary: OrderSlaSummary;
          };

          if (!isCancelled) {
            setSlaSummary(slaBody.summary);
          }
        }
      } catch {
        if (!isCancelled) {
          setLoadError(true);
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
  }, [tenantId, statusFilter, shopFilter, reloadKey]);

  // courier is freetext (see getCourierLogo above), not an enum -- options
  // are whatever couriers actually appear on this tenant's orders, built
  // from the full unfiltered list so picking one filter doesn't shrink the
  // options for the others.
  const carrierOptions = Array.from(
    new Set(
      orders
        .map((order) => order.courier)
        .filter((courier): courier is string => courier !== null),
    ),
  ).sort((a, b) => a.localeCompare(b));

  // Backend has no search param (see 375d7c8's commerce.ts) -- filtering
  // by order number/customer name, plus the advanced-filter-panel fields
  // below, is all client-side over the already status/shop-filtered page,
  // same as the mockup's ORDERS.filter().
  const visibleOrders = orders.filter((order) => {
    const query = search.trim().toLowerCase();

    const matchesQuery =
      !query ||
      (order.externalOrderId?.toLowerCase().includes(query) ?? false) ||
      (order.customerName?.toLowerCase().includes(query) ?? false);

    const matchesChannel =
      channelFilter === "all" || order.shopPlatform === channelFilter;

    const matchesCarrier =
      carrierFilter === "all" || order.courier === carrierFilter;

    const matchesPayment =
      paymentFilter === "all" || order.status === "unpaid";

    const matchesOrderDate =
      !orderDateFilter ||
      new Date(order.createdAt).toDateString() ===
        new Date(orderDateFilter).toDateString();

    const matchesDue = matchesDueBucket(order, dueFilter);

    return (
      matchesQuery &&
      matchesChannel &&
      matchesCarrier &&
      matchesPayment &&
      matchesOrderDate &&
      matchesDue
    );
  });

  async function handleStatusChange(orderId: number, status: OrderStatus) {
    setUpdatingOrderId(orderId);

    try {
      const response = await fetch(`/api/app/commerce/orders/${orderId}`, {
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

  function openNotePanel(order: Order) {
    setActionsMenuForOrderId(null);
    setNoteDraft(order.note ?? "");
    setNotePanelForOrderId(order.id);
  }

  // Separate endpoint from handleStatusChange -- see commerce.ts's
  // updateOrderNote comment: the หมายเหตุ action is a one-field update, not
  // part of the status PATCH.
  async function handleSaveNote(orderId: number) {
    setIsSavingNote(true);

    try {
      const response = await fetch(
        `/api/app/commerce/orders/${orderId}/note`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: noteDraft }),
        },
      );

      if (!response.ok) {
        return;
      }

      const body = (await response.json()) as { order: Order | null };

      if (body.order) {
        setOrders((prev) =>
          prev.map((order) => (order.id === orderId ? body.order! : order)),
        );
      }

      setNotePanelForOrderId(null);
    } finally {
      setIsSavingNote(false);
    }
  }

  // "in_transit" ("อยู่ระหว่างขนส่ง") is the closest real OrderStatus value
  // to "shipped" -- reuses the same single-order PATCH endpoint as the
  // per-row status <select>, just looped over the selection. Bulk print
  // label / create pack aren't wired to anything real yet (see
  // DocumentIcons above and CommerceShippingTab.tsx: no document
  // generation code exists), so those two stay disabled stubs.
  async function handleBulkMarkShipped() {
    setIsBulkActionRunning(true);

    try {
      const results = await Promise.all(
        selectedOrderIds.map(async (orderId) => {
          const response = await fetch(
            `/api/app/commerce/orders/${orderId}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ status: "in_transit" }),
            },
          );

          if (!response.ok) {
            return null;
          }

          const body = (await response.json()) as { order: Order | null };

          return body.order;
        }),
      );

      const updatedById = new Map(
        results
          .filter((order): order is Order => order !== null)
          .map((order) => [order.id, order]),
      );

      setOrders((prev) =>
        prev.map((order) => updatedById.get(order.id) ?? order),
      );
      setSelectedOrderIds([]);
    } finally {
      setIsBulkActionRunning(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {SLA_CARDS.map((card) => (
          <div
            key={card.key}
            className="rounded-2xl border border-[#DFE5F3] bg-white p-4"
          >
            <div className="mb-1 text-xs text-[#687292]">
              <span aria-hidden>{card.glyph}</span> {card.label}
            </div>
            <div
              className="text-xl font-semibold text-[#101936]"
              style={{ fontFamily: "monospace" }}
            >
              {slaSummary === null ? "…" : slaSummary[card.key]}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-xl border border-[#DFE5F3] bg-white px-3 py-2">
          <span aria-hidden className="text-[#687292]">
            🔎
          </span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="ค้นหาเลขคำสั่งซื้อ หรือชื่อลูกค้า..."
            className="flex-1 bg-transparent text-xs text-[#101936] outline-none placeholder:text-[#9AA5C7]"
          />
        </div>

        <select
          value={shopFilter}
          onChange={(event) =>
            setShopFilter(
              event.target.value === "all"
                ? "all"
                : Number(event.target.value),
            )
          }
          className="rounded-full border border-[#DFE5F3] bg-white px-3 py-1.5 text-xs font-medium text-[#101936] outline-none"
        >
          <option value="all">ทุกร้านค้า</option>
          {shops.map((shop) => (
            <option key={shop.id} value={shop.id}>
              {SHOP_PLATFORM_LABEL[shop.platform]} — {shop.shopName}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(event) =>
            setStatusFilter(event.target.value as OrderStatus | "all")
          }
          className="rounded-full border border-[#DFE5F3] bg-white px-3 py-1.5 text-xs font-medium text-[#101936] outline-none"
        >
          <option value="all">ทุกสถานะ</option>
          {ORDER_STATUS_VALUES.map((status) => (
            <option key={status} value={status}>
              {ORDER_STATUS_LABEL[status]}
            </option>
          ))}
        </select>

        {/* color is inline -- see StudioEntityModal.tsx's palette note:
            globals.css's unlayered `button { color: inherit }` beats any
            Tailwind text-* class on a <button>. */}
        <button
          type="button"
          onClick={() => setIsFilterPanelOpen((open) => !open)}
          className="rounded-full border border-[#DFE5F3] bg-white px-3 py-1.5 text-xs font-medium"
          style={{
            color: isFilterPanelOpen ? "#146BFF" : "#101936",
            borderColor: isFilterPanelOpen ? "#146BFF" : undefined,
          }}
        >
          ☷ ตัวกรอง {isFilterPanelOpen ? "⌃" : "⌄"}
        </button>
      </div>

      {isFilterPanelOpen && (
        <div className="rounded-2xl border border-[#DFE5F3] bg-white p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="text-xs font-medium text-[#687292]">
              ช่องทาง
              <select
                value={channelFilter}
                onChange={(event) =>
                  setChannelFilter(
                    event.target.value as ShopPlatform | "all",
                  )
                }
                className="mt-1 w-full rounded-lg border border-[#DFE5F3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#101936] outline-none"
              >
                <option value="all">ทุกช่องทาง</option>
                {(Object.keys(SHOP_PLATFORM_LABEL) as ShopPlatform[]).map(
                  (platform) => (
                    <option key={platform} value={platform}>
                      {SHOP_PLATFORM_LABEL[platform]}
                    </option>
                  ),
                )}
              </select>
            </label>

            <label className="text-xs font-medium text-[#687292]">
              ขนส่ง
              <select
                value={carrierFilter}
                onChange={(event) => setCarrierFilter(event.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DFE5F3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#101936] outline-none"
              >
                <option value="all">ทุกขนส่ง</option>
                {carrierOptions.map((courier) => (
                  <option key={courier} value={courier}>
                    {courier}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-[#687292]">
              การชำระเงิน
              <select
                value={paymentFilter}
                onChange={(event) =>
                  setPaymentFilter(event.target.value as PaymentFilter)
                }
                className="mt-1 w-full rounded-lg border border-[#DFE5F3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#101936] outline-none"
              >
                <option value="all">ทั้งหมด</option>
                <option value="unpaid">รอชำระเงิน</option>
              </select>
            </label>

            <label className="text-xs font-medium text-[#687292]">
              วันที่สั่งซื้อ
              <input
                type="date"
                value={orderDateFilter}
                onChange={(event) => setOrderDateFilter(event.target.value)}
                className="mt-1 w-full rounded-lg border border-[#DFE5F3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#101936] outline-none"
              />
            </label>

            <label className="text-xs font-medium text-[#687292]">
              กำหนดส่ง
              <select
                value={dueFilter}
                onChange={(event) =>
                  setDueFilter(event.target.value as DueBucket)
                }
                className="mt-1 w-full rounded-lg border border-[#DFE5F3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#101936] outline-none"
              >
                {(Object.keys(DUE_BUCKET_LABEL) as DueBucket[]).map(
                  (bucket) => (
                    <option key={bucket} value={bucket}>
                      {DUE_BUCKET_LABEL[bucket]}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>

          <div className="mt-3 flex justify-end gap-2">
            {/* color is inline -- see StudioEntityModal.tsx's palette
                note. */}
            <button
              type="button"
              onClick={clearAdvancedFilters}
              className="rounded-full border border-[#DFE5F3] px-3.5 py-1.5 text-xs font-medium"
              style={{ color: "#687292" }}
            >
              ล้างตัวกรอง
            </button>
            <button
              type="button"
              onClick={() => setIsFilterPanelOpen(false)}
              className="rounded-full bg-[#146BFF] px-3.5 py-1.5 text-xs font-medium"
              style={{ color: "#FFFFFF" }}
            >
              ใช้ตัวกรอง
            </button>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-[#DFE5F3] bg-white">
        {isLoading && (
          <div className="space-y-2 p-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        )}

        {!isLoading && loadError && (
          <div className="flex flex-col items-center gap-2 p-4 text-center text-xs text-[#687292]">
            <p>โหลดออเดอร์ไม่สำเร็จ ลองใหม่อีกครั้ง</p>
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="rounded-lg border border-[#DFE5F3] px-3 py-1.5 font-semibold text-[#146BFF]"
            >
              ลองอีกครั้ง
            </button>
          </div>
        )}

        {!isLoading && !loadError && orders.length === 0 && (
          <p className="p-4 text-xs text-[#687292]">ยังไม่มีออเดอร์</p>
        )}

        {!isLoading &&
          !loadError &&
          orders.length > 0 &&
          visibleOrders.length === 0 && (
            <p className="p-4 text-xs text-[#687292]">
              ไม่พบออเดอร์ตามเงื่อนไขที่เลือก
            </p>
          )}

        {!isLoading &&
          !loadError &&
          visibleOrders.map((order) => (
            <Fragment key={order.id}>
              <div className="flex flex-wrap items-center gap-3 border-b border-[#DFE5F3] px-4 py-3 last:border-b-0">
                <input
                  type="checkbox"
                  aria-label={`เลือกออเดอร์ #${order.id}`}
                  checked={selectedOrderIds.includes(order.id)}
                  onChange={(event) =>
                    setSelectedOrderIds((current) =>
                      event.target.checked
                        ? [...current, order.id]
                        : current.filter((id) => id !== order.id),
                    )
                  }
                  className="h-4 w-4 shrink-0 accent-[#146BFF]"
                />

                <LogoBadge
                  abbr={PLATFORM_LOGO[order.shopPlatform].abbr}
                  bg={PLATFORM_LOGO[order.shopPlatform].bg}
                />

                <div className="min-w-[160px] flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-medium text-[#101936]">
                    {order.customerName ?? "ลูกค้าไม่ระบุชื่อ"}
                    {order.isNewCustomer && (
                      <span className="rounded-full bg-[#E7F7E6] px-1.5 py-0.5 text-[10px] font-bold text-[#0CA30C]">
                        ลูกค้าใหม่
                      </span>
                    )}
                    {order.note && (
                      <span
                        title={order.note}
                        aria-label={`มีหมายเหตุ: ${order.note}`}
                        className="rounded-full bg-[#FFF4DD] px-1.5 py-0.5 text-[10px] font-bold text-[#C98500]"
                      >
                        📝 หมายเหตุ
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#687292]">
                    {SHOP_PLATFORM_LABEL[order.shopPlatform]} ·{" "}
                    {order.shopName}
                    {order.externalOrderId && ` · #${order.externalOrderId}`}
                  </div>
                </div>

                <div className="min-w-[140px] text-xs text-[#4C5771]">
                  {order.items.map((item, index) => (
                    <div key={index}>
                      {item.name}
                      {item.variantLabel && ` (${item.variantLabel})`} ×{" "}
                      {item.quantity}
                    </div>
                  ))}
                </div>

                <div
                  className="min-w-[80px] text-sm font-semibold text-[#101936]"
                  style={{ fontFamily: "monospace" }}
                >
                  {formatBaht(order.totalAmount)}
                </div>

                <div className="flex min-w-[110px] items-center gap-1.5 text-xs text-[#687292]">
                  {order.courier ? (
                    <LogoBadge
                      abbr={getCourierLogo(order.courier).abbr}
                      bg={getCourierLogo(order.courier).bg}
                      size={20}
                    />
                  ) : null}
                  <div>
                    {order.courier ?? "—"}
                    {order.trackingNumber && (
                      <div style={{ fontFamily: "monospace" }}>
                        {order.trackingNumber}
                      </div>
                    )}
                  </div>
                </div>

                <div className="min-w-[90px] text-xs text-[#687292]">
                  {formatDate(order.createdAt)}
                </div>

                <DocumentIcons
                  order={order}
                  isPanelOpen={docPanelForOrderId === order.id}
                  onToggle={() =>
                    setDocPanelForOrderId((current) =>
                      current === order.id ? null : order.id,
                    )
                  }
                />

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
                  className="rounded-full border border-[#DFE5F3] bg-white px-2 py-1 text-[11px] font-medium text-[#101936] outline-none disabled:opacity-50"
                >
                  {ORDER_STATUS_VALUES.map((status) => (
                    <option key={status} value={status}>
                      {ORDER_STATUS_LABEL[status]}
                    </option>
                  ))}
                </select>

                <div className="relative">
                  {/* color is inline -- see StudioEntityModal.tsx's
                      palette note. */}
                  <button
                    type="button"
                    onClick={() =>
                      setActionsMenuForOrderId((current) =>
                        current === order.id ? null : order.id,
                      )
                    }
                    aria-label={`การดำเนินการเพิ่มเติมสำหรับออเดอร์ #${order.id}`}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold hover:bg-[#F3F6FF]"
                    style={{ color: "#687292" }}
                  >
                    ⋯
                  </button>

                  {actionsMenuForOrderId === order.id && (
                    <div className="absolute right-0 top-8 z-10 min-w-[140px] rounded-xl border border-[#DFE5F3] bg-white p-1 shadow-lg">
                      <button
                        type="button"
                        onClick={() => openNotePanel(order)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#101936] hover:bg-[#F3F6FF]"
                      >
                        📝 หมายเหตุ
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {notePanelForOrderId === order.id && (
                <div className="border-b border-[#DFE5F3] bg-[#F3F6FF] px-4 py-3 last:border-b-0">
                  <div className="mb-2 text-xs font-medium text-[#687292]">
                    หมายเหตุออเดอร์
                  </div>

                  <textarea
                    value={noteDraft}
                    onChange={(event) => setNoteDraft(event.target.value)}
                    rows={3}
                    placeholder="เพิ่มหมายเหตุสำหรับออเดอร์นี้..."
                    className="w-full rounded-xl border border-[#DFE5F3] bg-white px-3 py-2 text-xs text-[#101936] outline-none placeholder:text-[#9AA5C7]"
                  />

                  <div className="mt-2 flex justify-end gap-2">
                    {/* color is inline -- see StudioEntityModal.tsx's
                        palette note. */}
                    <button
                      type="button"
                      onClick={() => setNotePanelForOrderId(null)}
                      className="rounded-full border border-[#DFE5F3] px-3 py-1.5 text-xs font-medium"
                      style={{ color: "#687292" }}
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveNote(order.id)}
                      disabled={isSavingNote}
                      className="rounded-full bg-[#146BFF] px-3.5 py-1.5 text-xs font-medium disabled:opacity-50"
                      style={{ color: "#FFFFFF" }}
                    >
                      {isSavingNote ? "กำลังบันทึก..." : "บันทึกหมายเหตุ"}
                    </button>
                  </div>
                </div>
              )}

              {docPanelForOrderId === order.id && (
                <div className="border-b border-[#DFE5F3] bg-[#F3F6FF] px-4 py-3 last:border-b-0">
                  <div className="mb-2 text-xs font-medium text-[#687292]">
                    เอกสารคำสั่งซื้อ
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {DOC_TYPE_VALUES.map((docType) => {
                      const issued = order.docsIssued.includes(docType);

                      return (
                        <div
                          key={docType}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#DFE5F3] bg-white px-3 py-2"
                        >
                          <span className="flex items-center gap-2 text-xs text-[#101936]">
                            <LogoBadge
                              abbr={DOC_TYPE_ABBR[docType]}
                              bg={issued ? "#0CA30C" : "#CBD3E6"}
                              size={16}
                            />
                            {DOC_TYPE_LABEL[docType]}
                            <span className="text-[10px] text-[#687292]">
                              {issued ? "(ออกแล้ว)" : "(ยังไม่ออก)"}
                            </span>
                          </span>

                          {/* color is inline -- see StudioEntityModal.tsx's
                              palette note: globals.css's unlayered
                              `button { color: inherit }` beats any
                              Tailwind text-* class on a <button>.
                              Disabled/honestly labeled -- same convention
                              as CommerceShippingTab.tsx: no document
                              generation exists yet, so this never claims
                              to do something it can't. */}
                          <button
                            type="button"
                            disabled
                            title="ฟีเจอร์นี้ยังไม่เปิดใช้งาน"
                            className="cursor-not-allowed rounded-full border border-[#DFE5F3] px-2.5 py-1 text-[11px] font-medium opacity-60"
                            style={{ color: "#687292" }}
                          >
                            {issued
                              ? "ดาวน์โหลด (เร็วๆ นี้)"
                              : "ออกเอกสาร (เร็วๆ นี้)"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </Fragment>
          ))}
      </div>

      {/* OwnerSidebar.tsx is a fixed w-[220px] flex sibling, not an
          overlay -- fixed positioning here starts past it (220px + 16px
          gutter) rather than centering across the whole viewport, so this
          never sits on top of the sidebar. color is inline on the
          buttons -- see StudioEntityModal.tsx's palette note. */}
      {selectedOrderIds.length > 0 && (
        <div className="fixed inset-x-4 bottom-4 z-30 md:inset-x-auto md:right-4 md:left-[236px]">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DFE5F3] bg-white px-4 py-3 shadow-lg">
            <div className="flex items-center gap-2">
              <span
                className="flex h-7 min-w-7 items-center justify-center rounded-full bg-[#101936] px-2 text-xs font-bold"
                style={{ color: "#F3F6FF" }}
              >
                {selectedOrderIds.length}
              </span>
              <div>
                <div className="text-xs font-semibold text-[#101936]">
                  เลือกคำสั่งซื้อแล้ว
                </div>
                <div className="text-[10px] text-[#687292]">
                  การเลือกจะถูกล้างเมื่อเปลี่ยนแท็บหรือตัวกรอง
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled
                title="ฟีเจอร์นี้ยังไม่เปิดใช้งาน"
                className="cursor-not-allowed rounded-full border border-[#DFE5F3] px-3 py-1.5 text-xs font-medium opacity-60"
                style={{ color: "#687292" }}
              >
                ▣ พิมพ์ฉลาก
              </button>

              <button
                type="button"
                disabled
                title="ฟีเจอร์นี้ยังไม่เปิดใช้งาน"
                className="cursor-not-allowed rounded-full border border-[#DFE5F3] px-3 py-1.5 text-xs font-medium opacity-60"
                style={{ color: "#687292" }}
              >
                ◫ สร้างแพ็ก
              </button>

              <button
                type="button"
                onClick={() => void handleBulkMarkShipped()}
                disabled={isBulkActionRunning}
                className="rounded-full bg-[#0CA30C] px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{ color: "#FFFFFF" }}
              >
                {isBulkActionRunning
                  ? "กำลังอัปเดต..."
                  : "✓ มาร์คว่าจัดส่งแล้ว"}
              </button>

              <button
                type="button"
                onClick={() => setSelectedOrderIds([])}
                className="rounded-full border border-[#DFE5F3] px-3 py-1.5 text-xs font-medium"
                style={{ color: "#687292" }}
              >
                ล้าง
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
