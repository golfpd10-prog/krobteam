"use client";

import Link from "next/link";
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

const ORDER_STATUS_STYLE: Record<OrderStatus, { bg: string; text: string }> = {
  to_print: { bg: "bg-[#FFF4DD]", text: "text-[#C98500]" },
  awaiting_pickup: { bg: "bg-[#FFF4DD]", text: "text-[#C98500]" },
  in_transit: { bg: "bg-[#E7F7E6]", text: "text-[#0CA30C]" },
  delivered: { bg: "bg-[#E7F7E6]", text: "text-[#0CA30C]" },
  completed: { bg: "bg-[#E7F7E6]", text: "text-[#0CA30C]" },
  failed: { bg: "bg-[#FBE7E7]", text: "text-[#D03B3B]" },
  unpaid: { bg: "bg-[#FBE7E7]", text: "text-[#D03B3B]" },
  paused: { bg: "bg-[#E8EDFA]", text: "text-[#687292]" },
  cancelled: { bg: "bg-[#E8EDFA]", text: "text-[#687292]" },
  returned: { bg: "bg-[#FBE7E7]", text: "text-[#D03B3B]" },
};

// Matches the mockup's CHANNEL_LOGO/COURIER_LOGO -- real brand colors, per
// platform (fixed 3-value enum, see ShopPlatform) and per known courier
// (courier is free text in the schema, not an enum -- getCourierLogo falls
// back to a generic badge for any string not in this fixed list rather
// than guessing a brand color for it).
const PLATFORM_LOGO: Record<ShopPlatform, { abbr: string; bg: string }> = {
  shopee: { abbr: "S", bg: "#EE4D2D" },
  lazada: { abbr: "L", bg: "#0F146D" },
  tiktok_shop: { abbr: "TS", bg: "#000000" },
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

// A currentColor-stroked SVG, not an emoji glyph -- CSS `color` doesn't
// reliably restyle color-emoji glyphs across browsers/fonts (see
// LogoBadge's background-color approach above, same underlying reason),
// and here the icon needs to shift color with the button's issued/
// not-issued state, so it has to actually respond to `color`.
function PrinterGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <path d="M5.5 7V3.5h9V7M4 7h12a1.5 1.5 0 0 1 1.5 1.5V13A1.5 1.5 0 0 1 16 14.5h-1.5v-3h-9v3H4A1.5 1.5 0 0 1 2.5 13V8.5A1.5 1.5 0 0 1 4 7Z" />
      <rect x="5.5" y="11.5" width="9" height="5" />
    </svg>
  );
}

// UI stub -- orders.docs_issued (20260805 migration) exists so this has
// real state to render against, but nothing writes to it yet (no document
// generation exists, see CommerceShippingTab.tsx's note) -- disabled,
// same convention as CommerceShippingTab.tsx's disabled buttons, never
// claim a capability that isn't built.
//
// Real Lazada document fetching (label/receipt via /order/document/get)
// was attempted 2026-08-14 but the low-level API call
// (fetchLazadaOrderDocument in lazada-open-platform.ts) was never
// actually implemented, so the feature didn't build -- reverted back to
// this stub pending a proper follow-up; see lazada-order-documents.ts's
// git history for the intended shape if picking this back up.
//
// Replaces the old DocumentIcons (1-letter L/P/D/R badges behind a
// click-to-expand panel, 2026-08-12 review: meaning wasn't clear without
// clicking/hovering first) with the full DOC_TYPE_LABEL text + a printer
// icon on every button, always visible -- no panel/toggle needed anymore
// since there's no longer any hidden detail the panel used to reveal.
// Stacked vertically (not a row) so the "เอกสาร" column doesn't have to
// grow as wide as 4 full Thai document names side by side.
// 2x2 grid, not the earlier 4-row vertical stack (2026-08-12 review: 4
// full-width rows made every order row too tall, dropping visible orders
// per screen to ~10) -- smaller icon/padding/font so 2 buttons fit a row
// without truncating any label text (still no ellipsis/hover-only text,
// per the same "always visible" requirement the earlier stack was built
// for -- text wraps onto a second line inside the button instead).
function DocumentButtons({ order }: { order: Order }) {
  return (
    <div className="grid grid-cols-2 gap-1">
      {DOC_TYPE_VALUES.map((docType) => {
        const issued = order.docsIssued.includes(docType);
        const color = issued ? "#0CA30C" : "#687292";

        return (
          <button
            key={docType}
            type="button"
            disabled
            title="ฟีเจอร์นี้ยังไม่เปิดใช้งาน"
            className={[
              "flex cursor-not-allowed items-center gap-0.5 rounded-md border px-1 py-0.5 text-left text-[8px] font-medium leading-tight",
              issued
                ? "border-[#0CA30C]/30 bg-[#E7F7E6]"
                : "border-owner-border bg-owner-plane",
            ].join(" ")}
            style={{ color }}
          >
            <PrinterGlyph size={9} />
            {DOC_TYPE_LABEL[docType]}
          </button>
        );
      })}
    </div>
  );
}

// Round 8 density fix -- mobile/tablet OrderCard's documents section (the
// desktop table's DocumentButtons above is untouched; this audit only
// flagged the card layout). No usage data exists to base a "most common"
// split on (docsIssued is confirmed always [] in production today, see
// DocumentButtons' own header comment) -- Owner-confirmed choice
// (2026-08-17): label + picking stay as compact inline icons, delivery +
// receipt move into the shared ⋯ overflow menu. All 4 stay reachable,
// nothing lost -- just placement.
const PRIMARY_CARD_DOC_TYPES: DocType[] = ["label", "picking"];
const SECONDARY_CARD_DOC_TYPES: DocType[] = DOC_TYPE_VALUES.filter(
  (docType) => !PRIMARY_CARD_DOC_TYPES.includes(docType),
);

// Round 9 refinement: the Owner's own screenshot showed these as bare
// icons with no visible text -- aria-label alone isn't visible on a
// touchscreen (no hover state to reveal title either), so it wasn't
// clear what each one does at a glance. Short forms, not the full
// DOC_TYPE_LABEL text (ฉลากจัดส่ง/ใบจัดเตรียมสินค้า are too long to sit
// next to a small icon without re-bloating the row this was built to
// shrink) -- only defined for the 2 primary card doc types, the other 2
// keep their full DOC_TYPE_LABEL text in the ⋯ menu where space isn't as
// tight.
const SHORT_DOC_TYPE_LABEL: Partial<Record<DocType, string>> = {
  label: "ฉลาก",
  picking: "เตรียมของ",
};

function CompactDocumentIcon({ docType, order }: { docType: DocType; order: Order }) {
  const issued = order.docsIssued.includes(docType);
  const color = issued ? "#0CA30C" : "#687292";

  return (
    <button
      type="button"
      disabled
      title={`${DOC_TYPE_LABEL[docType]} (ฟีเจอร์นี้ยังไม่เปิดใช้งาน)`}
      className={[
        "flex shrink-0 cursor-not-allowed items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-medium",
        issued
          ? "border-[#0CA30C]/30 bg-[#E7F7E6]"
          : "border-owner-border bg-owner-plane",
      ].join(" ")}
      style={{ color }}
    >
      <PrinterGlyph size={11} />
      {SHORT_DOC_TYPE_LABEL[docType] ?? DOC_TYPE_LABEL[docType]}
    </button>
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

// Lazada's own payment_method values -- confirmed against the full backfill
// of all 278 real orders (shop id=9, 2026-08-14), not just the original
// 5-order sample: COD (95), PAY_LATER (54), MIXEDCARD (50), PROMPTPAY (32),
// PAYMENT_ACCOUNT (11), TMN_EXPRESS (8), 4 distinct VIRTUAL_ACCOUNT_
// DEEPLINK_<bank> variants (20 combined -- bank-specific deeplinks, not
// worth a separate label each), PURE_ZERO_PRICE (1, a fully-voucher-
// covered order), AC_WALLET_RABBIT_LINE_PAY (1), and 6 orders with an
// empty string (renders no tag at all -- see the falsy check below, not a
// bug). Not exhaustively documented by Lazada, so this stays an open
// string, not a fixed enum -- same "don't guess for the unknown case"
// convention as getCourierLogo above, an unmapped value still renders
// (underscores -> spaces) instead of silently disappearing.
const PAYMENT_METHOD_LABEL: Record<string, string> = {
  COD: "เก็บเงินปลายทาง",
  PROMPTPAY: "พร้อมเพย์",
  PAY_LATER: "จ่ายทีหลัง",
  MIXEDCARD: "บัตรผสม",
  CREDIT_CARD: "บัตรเครดิต",
  PAYMENT_ACCOUNT: "บัญชีชำระเงิน Lazada",
  TMN_EXPRESS: "TrueMoney Wallet",
  PURE_ZERO_PRICE: "ยอดชำระ 0 บาท (ใช้ส่วนลดทั้งหมด)",
  AC_WALLET_RABBIT_LINE_PAY: "Rabbit LINE Pay",
};

function formatPaymentMethod(method: string): string {
  if (method.startsWith("VIRTUAL_ACCOUNT")) {
    return "เวอร์ชวลแอคเคาท์";
  }

  return (
    PAYMENT_METHOD_LABEL[method] ??
    method
      .toLowerCase()
      .replaceAll("_", " ")
      .replace(/^./, (c) => c.toUpperCase())
  );
}

function PaymentMethodTag({ method }: { method: string }) {
  return (
    <span className="inline-block rounded-full bg-owner-plane px-2 py-0.5 text-[10.5px] font-medium text-owner-ink-2">
      {formatPaymentMethod(method)}
    </span>
  );
}

// timeZone pinned explicitly -- same hydration-mismatch class as
// AgendaCmoView.tsx's formatScheduledAt (see its comment). Doesn't
// currently trigger a hydration warning here since `orders` starts empty
// and only ever populates via this component's own client-side fetch
// (never server-provided), but the bug would resurface the moment this
// data ever becomes SSR-provided -- fixing now rather than leaving a
// latent copy of the same mistake.
function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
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

// UX audit Phase 1B (2026-08-17): desktop column picker. checkbox/actions
// (⋯) are never in this list -- always shown, not user-configurable, same
// as before. No column-picker convention existed anywhere in this
// codebase to follow (confirmed via investigation) -- this is a
// first-of-its-kind pattern here, kept deliberately simple (a flat
// checkbox list, no drag-reorder) rather than over-building.
type ColumnKey =
  | "customer"
  | "customerCode"
  | "products"
  | "quantity"
  | "amount"
  | "courier"
  | "tracking"
  | "createdAt"
  | "documents"
  | "status";

const COLUMN_LABEL: Record<ColumnKey, string> = {
  customer: "ชื่อลูกค้า",
  // Round 8 desktop-width fix (Owner's own DevTools check at
  // 1024/1280px, 2026-08-17): still a real toggle in the picker, but no
  // longer renders its own <th>/<td> -- stacked as a second line inside
  // the customer cell instead (see that <td>'s own comment), freeing a
  // whole column's worth of width without dropping the field.
  customerCode: "รหัสลูกค้า",
  products: "สินค้าที่สั่งซื้อ",
  quantity: "จำนวน",
  amount: "ยอดขาย",
  courier: "ขนส่ง",
  tracking: "เลขพัสดุ",
  createdAt: "วันที่สร้าง",
  documents: "เอกสาร",
  status: "สถานะคำสั่งซื้อ",
};

// Fixed render order -- the picker and the table always list/render
// columns in this order regardless of toggle state, so turning a column
// back on doesn't reshuffle the ones already visible.
const COLUMN_ORDER: ColumnKey[] = [
  "customer",
  "customerCode",
  "products",
  "quantity",
  "amount",
  "courier",
  "tracking",
  "createdAt",
  "documents",
  "status",
];

// Chosen to comfortably fit a 1280px viewport (sidebar ~220px + padding
// leaves roughly 1000-1040px of real content width) -- the two widest
// columns (products' unbounded item list, documents' 2x2 button grid)
// stay off only for documents (Owner-confirmed decision: currently inert,
// see DocumentButtons' own comment, so hiding it by default costs nothing
// real). products stays on since "what was ordered" isn't optional info.
// customerCode/quantity/createdAt are the three genuinely skippable-by-
// default columns -- all narrow individually, but every column adds up,
// and none of the three is essential to act on an order at a glance.
const DEFAULT_VISIBLE_COLUMNS: ColumnKey[] = [
  "customer",
  "products",
  "amount",
  "courier",
  "tracking",
  "status",
];

const ORDERS_COLUMNS_STORAGE_KEY = "commerce-orders-visible-columns";

function isColumnKey(value: unknown): value is ColumnKey {
  return typeof value === "string" && COLUMN_ORDER.includes(value as ColumnKey);
}

function loadStoredColumns(): ColumnKey[] | null {
  try {
    const raw = window.localStorage.getItem(ORDERS_COLUMNS_STORAGE_KEY);

    if (!raw) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return null;
    }

    const filtered = parsed.filter(isColumnKey);

    return filtered.length > 0 ? filtered : null;
  } catch {
    // Corrupt/unavailable localStorage (private browsing, quota, hand-
    // edited value) -- fall back to defaults rather than throw.
    return null;
  }
}

// Tablet/mobile equivalent of the desktop table's <tr> -- not a fixed
// subset of the column-picker's columns, since the card has its own
// locked field set (per the audit spec) rather than being user-
// configurable. Consumes the exact same state/handlers the table row
// uses (passed down as props, not duplicated) -- selection, status edit,
// actions menu, and note panel all stay backed by the one set of state
// CommerceOrdersTab owns, so both layouts always agree.
//
// Section order matches the locked spec exactly: order number+store ->
// customer+products -> amount+payment status -> status+shipping ->
// tracking number -> documents+overflow menu. "amount+payment status"
// and "status+shipping" both read from order.status, the single
// overloaded field (see UNSHIPPED_STATUSES/OrderStatus's own comments) --
// there's no second payment-status or shipping-status column to pull a
// distinct value from, so payment status here is only ever the "unpaid"
// shortcut (same one PaymentFilter already uses), and shipping status is
// the same select as order status, not a second control.
function OrderCard({
  order,
  isSelected,
  onToggleSelect,
  isUpdatingStatus,
  onStatusChange,
  isActionsMenuOpen,
  onToggleActionsMenu,
  onOpenNotePanel,
  onCancelOrder,
  isNotePanelOpen,
  noteDraft,
  onNoteDraftChange,
  onSaveNote,
  isSavingNote,
  onCloseNotePanel,
}: {
  order: Order;
  isSelected: boolean;
  onToggleSelect: (checked: boolean) => void;
  isUpdatingStatus: boolean;
  onStatusChange: (status: OrderStatus) => void;
  isActionsMenuOpen: boolean;
  onToggleActionsMenu: () => void;
  onOpenNotePanel: () => void;
  onCancelOrder: () => void;
  isNotePanelOpen: boolean;
  noteDraft: string;
  onNoteDraftChange: (value: string) => void;
  onSaveNote: () => void;
  isSavingNote: boolean;
  onCloseNotePanel: () => void;
}) {
  const style = ORDER_STATUS_STYLE[order.status];

  return (
    <div className="rounded-2xl border border-[#DFE5F3] bg-white p-3.5">
      {/* 1. order number + store */}
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          aria-label={`เลือกออเดอร์ #${order.id}`}
          checked={isSelected}
          onChange={(event) => onToggleSelect(event.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-owner-brand"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 font-semibold text-owner-ink">
            <LogoBadge
              abbr={PLATFORM_LOGO[order.shopPlatform].abbr}
              bg={PLATFORM_LOGO[order.shopPlatform].bg}
              size={18}
            />
            {order.externalOrderId ? `#${order.externalOrderId}` : `#${order.id}`}
          </div>
          <div className="mt-0.5 text-[11px] text-owner-muted">
            {SHOP_PLATFORM_LABEL[order.shopPlatform]}
            {order.shopName ? ` · ${order.shopName}` : ""}
          </div>
        </div>
      </div>

      {/* 2. customer + products */}
      <div className="mt-3 border-t border-owner-grid pt-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-owner-ink">
          {order.customerName ?? "ลูกค้าไม่ระบุชื่อ"}
          {order.isNewCustomer && (
            <span className="rounded-full bg-[#E7F7E6] px-1.5 py-0.5 text-[10px] font-bold text-[#0CA30C]">
              ใหม่
            </span>
          )}
          {order.note && (
            <span
              title={order.note}
              aria-label={`มีหมายเหตุ: ${order.note}`}
              className="rounded-full bg-[#FFF4DD] px-1.5 py-0.5 text-[10px] font-bold text-[#C98500]"
            >
              📝
            </span>
          )}
        </div>

        <div className="mt-2 space-y-1.5">
          {order.items.map((item, index) => (
            <div
              key={index}
              className="flex items-start gap-2 text-[12.5px] text-owner-ink-2"
            >
              {item.imageUrl ? (
                <img
                  src={item.imageUrl}
                  alt={item.name}
                  className="h-8 w-8 shrink-0 rounded-md border border-owner-border object-cover"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-owner-border bg-owner-plane text-[13px]"
                >
                  📦
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate">
                  {item.name} × {item.quantity}
                </div>
                {item.variantLabel && (
                  <div className="text-[11px] text-owner-muted">
                    {item.variantLabel}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. amount + payment status */}
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-owner-grid pt-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
          ยอดขาย
        </span>
        <div className="text-right">
          <div
            className="font-semibold text-owner-ink"
            style={{ fontFamily: "monospace" }}
          >
            {formatBaht(order.netAmount ?? order.totalAmount)}
          </div>
          <div className="mt-1 flex flex-wrap justify-end gap-1.5">
            {order.paymentMethod && (
              <PaymentMethodTag method={order.paymentMethod} />
            )}
            {order.status === "unpaid" && (
              <span className="rounded-full bg-[#FBE7E7] px-2 py-0.5 text-[10.5px] font-medium text-[#D03B3B]">
                รอชำระเงิน
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 4. status + shipping -- one control, one field (order.status),
          not two -- see this component's own header comment. Round 10
          correction: this belongs right after amount/payment (4th
          position overall: order+store, customer+products, amount+
          payment, status+shipping, tracking, documents last) -- Round 9
          moved it to the very end based on a superseded instruction;
          the corrected UX audit spec puts documents last, not status.
          Dropped the separate "สถานะ" field-name label (kept as
          aria-label -- the colored pill is self-descriptive by
          position/color, same as every other section here reads without
          needing the label repeated) and capped the select's width/
          padding/font so a long status label can't stretch the row. */}
      <div className="mt-3 flex items-center border-t border-owner-grid pt-3">
        <select
          value={order.status}
          disabled={isUpdatingStatus}
          onChange={(event) =>
            onStatusChange(event.target.value as OrderStatus)
          }
          aria-label="สถานะคำสั่งซื้อ"
          className={[
            "max-w-[150px] truncate rounded-full border-0 px-2 py-0.5 text-[10.5px] font-bold outline-none disabled:opacity-50",
            style.bg,
            style.text,
          ].join(" ")}
        >
          {ORDER_STATUS_VALUES.map((status) => (
            <option key={status} value={status}>
              {ORDER_STATUS_LABEL[status]}
            </option>
          ))}
        </select>
      </div>

      {/* 5. tracking number (courier badge alongside it -- shipping
          carrier and tracking number are the same "how is this getting
          there" concern). */}
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-owner-grid pt-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
          เลขพัสดุ
        </span>
        <div className="text-right text-[12.5px] text-owner-ink-2">
          {order.courier && (
            <div className="mb-1 flex items-center justify-end gap-1.5">
              <LogoBadge
                abbr={getCourierLogo(order.courier).abbr}
                bg={getCourierLogo(order.courier).bg}
                size={16}
              />
              {order.courier}
            </div>
          )}
          <div style={{ fontFamily: "monospace" }}>
            {order.trackingNumber ?? "—"}
          </div>
        </div>
      </div>

      {/* 6. documents + overflow menu -- last, per the corrected UX
          audit spec (Round 10) -- grouped in one row per the locked
          spec. Round 8 density fix: DocumentButtons' 4-button 2x2 grid
          (fine on the desktop table, which this audit didn't flag) was
          the single bulkiest element in the card -- replaced here with 2
          compact icon buttons (the Owner-confirmed primary pair, now
          with visible short-text labels too, not icon-only -- Round 9:
          aria-label alone isn't visible on a touchscreen) plus the other
          2 folded into the same ⋯ menu as หมายเหตุ/ยกเลิก. Nothing lost:
          all 4 document actions are still reachable, just not all
          inline. */}
      <div className="mt-3 flex items-center justify-between gap-3 border-t border-owner-grid pt-3">
        <div className="flex items-center gap-1.5">
          {PRIMARY_CARD_DOC_TYPES.map((docType) => (
            <CompactDocumentIcon key={docType} docType={docType} order={order} />
          ))}
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={onToggleActionsMenu}
            aria-label={`การดำเนินการเพิ่มเติมสำหรับออเดอร์ #${order.id}`}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold hover:bg-owner-plane"
            style={{ color: "#687292" }}
          >
            ⋯
          </button>

          {isActionsMenuOpen && (
            <div className="absolute right-0 top-8 z-10 min-w-[180px] rounded-xl border border-owner-border bg-white p-1 shadow-lg">
              {SECONDARY_CARD_DOC_TYPES.map((docType) => {
                const issued = order.docsIssued.includes(docType);

                return (
                  <button
                    key={docType}
                    type="button"
                    disabled
                    title="ฟีเจอร์นี้ยังไม่เปิดใช้งาน"
                    className={[
                      "flex w-full cursor-not-allowed items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium disabled:opacity-50",
                      issued ? "text-[#0CA30C]" : "text-owner-ink-2",
                    ].join(" ")}
                  >
                    <PrinterGlyph size={12} />
                    {DOC_TYPE_LABEL[docType]}
                  </button>
                );
              })}

              <div className="my-1 border-t border-owner-grid" />

              <button
                type="button"
                onClick={onOpenNotePanel}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-owner-ink hover:bg-owner-plane"
              >
                📝 หมายเหตุ
              </button>
              <button
                type="button"
                onClick={onCancelOrder}
                disabled={order.status === "cancelled"}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#D03B3B] hover:bg-owner-plane disabled:cursor-not-allowed disabled:opacity-50"
              >
                ✕ ยกเลิกคำสั่งซื้อ
              </button>
            </div>
          )}
        </div>
      </div>

      {isNotePanelOpen && (
        <div className="mt-3 rounded-xl bg-owner-plane p-3">
          <div className="mb-2 text-xs font-medium text-owner-muted">
            หมายเหตุออเดอร์
          </div>

          <textarea
            value={noteDraft}
            onChange={(event) => onNoteDraftChange(event.target.value)}
            rows={3}
            placeholder="เพิ่มหมายเหตุสำหรับออเดอร์นี้..."
            className="w-full rounded-xl border border-owner-border bg-white px-3 py-2 text-xs text-owner-ink outline-none placeholder:text-[#9AA5C7]"
          />

          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onCloseNotePanel}
              className="rounded-full border border-owner-border px-3 py-1.5 text-xs font-medium"
              style={{ color: "#687292" }}
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={onSaveNote}
              disabled={isSavingNote}
              className="rounded-full bg-owner-brand px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              {isSavingNote ? "กำลังบันทึก..." : "บันทึกหมายเหตุ"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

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
  const [actionsMenuForOrderId, setActionsMenuForOrderId] = useState<
    number | null
  >(null);
  const [notePanelForOrderId, setNotePanelForOrderId] = useState<
    number | null
  >(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [isSavingNote, setIsSavingNote] = useState(false);

  const [isFilterPanelOpen, setIsFilterPanelOpen] = useState(false);
  // Starts at the hardcoded defaults on every render (server and client
  // alike) so there's no SSR/client mismatch -- localStorage is only ever
  // read inside the effect below, which only runs client-side after
  // mount, same reasoning as every other "read persisted state" effect in
  // this codebase (e.g. ChatWidgetProvider.tsx's session id).
  const [visibleColumns, setVisibleColumns] = useState<Set<ColumnKey>>(
    () => new Set(DEFAULT_VISIBLE_COLUMNS),
  );
  const [isColumnPickerOpen, setIsColumnPickerOpen] = useState(false);

  useEffect(() => {
    const stored = loadStoredColumns();

    if (stored) {
      setVisibleColumns(new Set(stored));
    }
  }, []);

  function toggleColumn(column: ColumnKey) {
    setVisibleColumns((current) => {
      const next = new Set(current);

      if (next.has(column)) {
        next.delete(column);
      } else {
        next.add(column);
      }

      try {
        window.localStorage.setItem(
          ORDERS_COLUMNS_STORAGE_KEY,
          JSON.stringify(Array.from(next)),
        );
      } catch {
        // Persisting is a convenience -- a failed write (quota, private
        // browsing) just means the choice doesn't survive a reload,
        // not worth surfacing as an error.
      }

      return next;
    });
  }
  const [channelFilter, setChannelFilter] = useState<ShopPlatform | "all">(
    "all",
  );
  const [carrierFilter, setCarrierFilter] = useState<string | "all">("all");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("all");
  const [orderDateFilter, setOrderDateFilter] = useState("");
  const [dueFilter, setDueFilter] = useState<DueBucket>("all");

  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([]);
  const [isBulkActionRunning, setIsBulkActionRunning] = useState(false);
  const [page, setPage] = useState(1);
  // Default 20, not the old hardcoded 10 -- was fixed at 10 rows/page
  // regardless of screen size, capping visible orders per screen lower
  // than necessary (2026-08-12 review). Its own <select> onChange (below)
  // resets `page` directly rather than through an effect -- the change is
  // known at the exact moment it happens, no need to react to it after
  // the fact. Doesn't touch selectedOrderIds -- unlike an actual filter
  // change, a page-size change doesn't alter which orders match.
  const [pageSize, setPageSize] = useState(20);

  // Clears whenever any tab/shop/search/advanced filter changes -- a
  // selection made under one set of filters shouldn't silently carry over
  // and apply to a different, now-hidden set of orders. Same reasoning as
  // CustomerList.tsx's identical reset effect -- page resets alongside it
  // for the same reason (a page number from one filtered view doesn't mean
  // anything once the underlying row set changes).
  useEffect(() => {
    setSelectedOrderIds([]);
    setPage(1);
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

  // Same pagination pattern as CustomerList.tsx (Round 3's table) -- 500
  // orders can load in one page from the API (listOrders' LIMIT 500), so
  // rendering all of them at once instead of paging would make the table
  // itself the slow part. pageSize itself is now Owner-adjustable (state
  // above), not a fixed constant.
  const pageCount = Math.max(1, Math.ceil(visibleOrders.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * pageSize;
  const pagedOrders = visibleOrders.slice(pageStart, pageStart + pageSize);

  const allVisibleSelected =
    visibleOrders.length > 0 &&
    visibleOrders.every((order) => selectedOrderIds.includes(order.id));

  function toggleSelectAllVisible() {
    setSelectedOrderIds((current) => {
      if (allVisibleSelected) {
        const visibleIds = new Set(visibleOrders.map((order) => order.id));

        return current.filter((id) => !visibleIds.has(id));
      }

      const next = new Set(current);

      for (const order of visibleOrders) {
        next.add(order.id);
      }

      return Array.from(next);
    });
  }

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

  // Reuses the same status PATCH as the status <select> -- "cancelled" is
  // already one of the 10 real OrderStatus values, no separate endpoint
  // needed. window.confirm matches this codebase's existing convention for
  // a one-off destructive confirmation (see KnowledgeBaseManager.tsx's
  // document delete, ConnectionsManager.tsx's disconnect).
  async function handleCancelOrder(order: Order) {
    setActionsMenuForOrderId(null);

    const confirmed = window.confirm(
      `ต้องการยกเลิกคำสั่งซื้อ${order.externalOrderId ? ` #${order.externalOrderId}` : ` #${order.id}`} ใช่หรือไม่?`,
    );

    if (!confirmed) {
      return;
    }

    await handleStatusChange(order.id, "cancelled");
  }

  // "in_transit" ("อยู่ระหว่างขนส่ง") is the closest real OrderStatus value
  // to "shipped" -- reuses the same single-order PATCH endpoint as the
  // per-row status <select>, just looped over the selection. Bulk print
  // label / create pack aren't wired to anything real yet (see
  // DocumentButtons above and CommerceShippingTab.tsx: no document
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

        {/* Desktop-table-only -- the mobile/tablet card layout has a
            fixed field set per the locked spec, not user-configurable, so
            this control has no meaning there. hidden below lg to match
            the table's own hidden lg:block below. */}
        <div className="relative hidden lg:block">
          <button
            type="button"
            onClick={() => setIsColumnPickerOpen((open) => !open)}
            className="rounded-full border border-[#DFE5F3] bg-white px-3 py-1.5 text-xs font-medium"
            style={{
              color: isColumnPickerOpen ? "#146BFF" : "#101936",
              borderColor: isColumnPickerOpen ? "#146BFF" : undefined,
            }}
          >
            ⚙ คอลัมน์ {isColumnPickerOpen ? "⌃" : "⌄"}
          </button>

          {isColumnPickerOpen && (
            <div className="absolute right-0 top-9 z-20 min-w-[200px] rounded-xl border border-[#DFE5F3] bg-white p-2 shadow-lg">
              {COLUMN_ORDER.map((column) => (
                <label
                  key={column}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-[#101936] hover:bg-owner-plane"
                >
                  <input
                    type="checkbox"
                    checked={visibleColumns.has(column)}
                    onChange={() => toggleColumn(column)}
                    className="h-3.5 w-3.5 cursor-pointer accent-owner-brand"
                  />
                  {COLUMN_LABEL[column]}
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Round 6 (reaffirms Round 5 P1-3): for orders coming in via a
            Facebook/LINE chat rather than a connected marketplace --
            ManualOrderForm.tsx never asks for shopId, the API resolves the
            tenant's manual shop on demand. */}
        <Link
          href="/app/commerce/orders/new"
          prefetch={false}
          className="rounded-full bg-[#146BFF] px-3.5 py-1.5 text-xs font-bold text-white"
        >
          + สร้างออเดอร์ด้วยตนเอง
        </Link>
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

        {!isLoading && !loadError && visibleOrders.length > 0 && (
          <>
            {/* Same table pattern as CustomerList.tsx (Round 3): owner-*
                tokens, select-all checkbox column, uppercase-tracked
                header, paginated body, "แสดง X–Y จาก Z รายการ" footer. */}
            {/* hidden below lg -- see the lg:hidden card list rendered
                after this block for the tablet/mobile equivalent. */}
            <div className="hidden overflow-x-auto lg:block">
              {/* Round 9 1024px fix: min-w-[920px] here was the actual
                  binding constraint at 1024px viewport (measured with
                  Playwright) -- shrinking individual columns had no
                  effect on the table's total rendered width since the
                  browser just redistributed the freed space to
                  neighboring columns to satisfy this floor. w-full alone
                  (still fills available container width at 1280/1440)
                  plus each column's own content/truncation now
                  determines the minimum, not an artificial floor. */}
              <table className="w-full min-w-0 border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className="w-8 border-b border-owner-grid px-2.5 pb-2.5">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        aria-label="เลือกออเดอร์ทั้งหมด"
                        className="h-4 w-4 cursor-pointer accent-owner-brand"
                      />
                    </th>
                    {/* Round 8 desktop-width fix: customerCode no longer
                        gets its own <th>/<td> -- folded into this cell as
                        a stacked second line (see the <td> below) so the
                        column set doesn't need its own dedicated width
                        budget. The customerCode toggle in the picker
                        still exists and still controls whether it shows,
                        just not as a separate column anymore. */}
                    {visibleColumns.has("customer") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        ชื่อลูกค้า
                      </th>
                    )}
                    {visibleColumns.has("products") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        สินค้าที่สั่งซื้อ
                      </th>
                    )}
                    {visibleColumns.has("quantity") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-right text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        จำนวน
                      </th>
                    )}
                    {visibleColumns.has("amount") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-right text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        ยอดขาย
                      </th>
                    )}
                    {visibleColumns.has("courier") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        ขนส่ง
                      </th>
                    )}
                    {visibleColumns.has("tracking") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        เลขพัสดุ
                      </th>
                    )}
                    {visibleColumns.has("createdAt") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        วันที่สร้าง
                      </th>
                    )}
                    {visibleColumns.has("documents") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        เอกสาร
                      </th>
                    )}
                    {visibleColumns.has("status") && (
                      <th className="border-b border-owner-grid px-2.5 pb-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.03em] text-owner-muted">
                        สถานะคำสั่งซื้อ
                      </th>
                    )}
                    <th className="w-8 border-b border-owner-grid px-2.5 pb-2.5" />
                  </tr>
                </thead>

                <tbody>
                  {pagedOrders.map((order) => {
                    const style = ORDER_STATUS_STYLE[order.status];

                    return (
                      <Fragment key={order.id}>
                        <tr className="border-b border-owner-grid last:border-b-0">
                          <td className="px-2.5 py-3">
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
                              className="h-4 w-4 cursor-pointer accent-owner-brand"
                            />
                          </td>

                          {visibleColumns.has("customer") && (
                            // Round 9 1024px fix: measured with Playwright
                            // (real browser, real viewport) that this
                            // column's actual width driver was the
                            // platform+order-id sub-line below --
                            // externalOrderId is a long unbroken digit
                            // string (e.g. "1113307064007420", ~16
                            // chars), and with no cap the table's auto
                            // layout sized the whole column to fit it
                            // untruncated (measured 233px at 1024px
                            // viewport, pushing สถานะ and the actions
                            // column off-screen). max-w-[190px] here
                            // caps what auto-layout uses as this column's
                            // preferred width; truncate+title on each
                            // line below shows "..." instead of
                            // overflowing, full text still available on
                            // hover -- no data lost, just not force-
                            // fit on one line anymore.
                            <td className="max-w-[150px] px-2 py-3">
                              <div className="flex items-center gap-1.5 truncate font-semibold text-owner-ink">
                                <span className="truncate" title={order.customerName ?? undefined}>
                                  {order.customerName ?? "ลูกค้าไม่ระบุชื่อ"}
                                </span>
                                {order.isNewCustomer && (
                                  <span className="shrink-0 rounded-full bg-[#E7F7E6] px-1.5 py-0.5 text-[10px] font-bold text-[#0CA30C]">
                                    ใหม่
                                  </span>
                                )}
                                {order.note && (
                                  <span
                                    title={order.note}
                                    aria-label={`มีหมายเหตุ: ${order.note}`}
                                    className="shrink-0 rounded-full bg-[#FFF4DD] px-1.5 py-0.5 text-[10px] font-bold text-[#C98500]"
                                  >
                                    📝
                                  </span>
                                )}
                              </div>
                              <div
                                className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-owner-muted"
                                title={
                                  order.externalOrderId
                                    ? `${SHOP_PLATFORM_LABEL[order.shopPlatform]} · #${order.externalOrderId}`
                                    : SHOP_PLATFORM_LABEL[order.shopPlatform]
                                }
                              >
                                <LogoBadge
                                  abbr={PLATFORM_LOGO[order.shopPlatform].abbr}
                                  bg={PLATFORM_LOGO[order.shopPlatform].bg}
                                  size={16}
                                />
                                <span className="truncate">
                                  {SHOP_PLATFORM_LABEL[order.shopPlatform]}
                                  {order.externalOrderId &&
                                    ` · #${order.externalOrderId}`}
                                </span>
                              </div>
                              {/* Round 8 desktop-width fix (Owner's own
                                  DevTools check at 1024/1280px): stacked
                                  as a 3rd line here instead of its own
                                  column -- frees real column-count width
                                  without dropping the field. */}
                              {visibleColumns.has("customerCode") && (
                                <div className="mt-0.5 truncate text-[11px] text-owner-ink-2">
                                  {order.customerCode ?? "—"}
                                </div>
                              )}
                            </td>
                          )}

                          {visibleColumns.has("products") && (
                          <td className="max-w-[110px] px-2 py-3 text-owner-ink-2">
                            {order.items.map((item, index) => (
                              <div
                                key={index}
                                className={[
                                  "flex items-start gap-2",
                                  index > 0 ? "mt-1.5" : undefined,
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                              >
                                {/* Plain <img>, not next/image -- Lazada's
                                    CDN (th-live-01.slatic.net and
                                    sibling hosts) isn't in next.config's
                                    images.remotePatterns, and nothing else
                                    in this app uses next/image yet, so
                                    adding that config for one thumbnail
                                    isn't worth it here. 📦 placeholder for
                                    items with no imageUrl (manual orders,
                                    or a SKU the fallback lookup couldn't
                                    match) -- never an empty gap in the
                                    row. */}
                                {item.imageUrl ? (
                                  <img
                                    src={item.imageUrl}
                                    alt={item.name}
                                    className="h-8 w-8 shrink-0 rounded-md border border-owner-border object-cover"
                                  />
                                ) : (
                                  <div
                                    aria-hidden="true"
                                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-owner-border bg-owner-plane text-[13px]"
                                  >
                                    📦
                                  </div>
                                )}

                                <div className="min-w-0 flex-1">
                                  <div className="truncate" title={item.name}>
                                    {item.name}
                                  </div>
                                  {/* Own line, smaller + muted -- was
                                      "name (variantLabel)" on one line,
                                      which read as one run-on string (2026-08-12
                                      review: a bundle SKU's variantLabel like
                                      "จำนวน:2 ขวด" blended into the name and
                                      was easy to misread as part of it). */}
                                  {item.variantLabel && (
                                    <div
                                      className="truncate text-[11px] text-owner-muted"
                                      title={item.variantLabel}
                                    >
                                      {item.variantLabel}
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </td>
                          )}

                          {/* Separate column, not a "× N" suffix on the
                              item name -- a bundle SKU's variantLabel can
                              itself contain a count (e.g. "จำนวน:2 ขวด",
                              the product's own name/description, not the
                              real quantity), which read as contradictory
                              next to a "× 1" suffix. A dedicated labeled
                              column has no such ambiguity. */}
                          {visibleColumns.has("quantity") && (
                            <td className="px-2.5 py-3 text-right text-owner-ink-2">
                              {order.items.map((item, index) => (
                                <div key={index}>{item.quantity}</div>
                              ))}
                            </td>
                          )}

                          {visibleColumns.has("amount") && (
                            <td
                              className="px-2 py-3 text-right font-semibold text-owner-ink"
                              style={{ fontFamily: "monospace" }}
                            >
                              {/* netAmount (Lazada's post-voucher paid_price
                                  sum) is the real "ยอดขาย" once it exists --
                                  falls back to the gross totalAmount for
                                  manual orders and any Lazada order not yet
                                  backfilled, same convention as the price
                                  fallback in commerce-sync.ts. */}
                              {formatBaht(order.netAmount ?? order.totalAmount)}
                              {order.paymentMethod ? (
                                <div className="mt-1 flex justify-end">
                                  <PaymentMethodTag method={order.paymentMethod} />
                                </div>
                              ) : null}
                            </td>
                          )}

                          {visibleColumns.has("courier") && (
                            <td className="px-2 py-3 text-owner-ink-2">
                              {order.courier ? (
                                <div className="flex items-center gap-1.5">
                                  <LogoBadge
                                    abbr={getCourierLogo(order.courier).abbr}
                                    bg={getCourierLogo(order.courier).bg}
                                    size={18}
                                  />
                                  {order.courier}
                                </div>
                              ) : (
                                "—"
                              )}
                            </td>
                          )}

                          {visibleColumns.has("tracking") && (
                            <td
                              className="max-w-[90px] truncate px-2 py-3 text-owner-ink-2"
                              style={{ fontFamily: "monospace" }}
                              title={order.trackingNumber ?? undefined}
                            >
                              {order.trackingNumber ?? "—"}
                            </td>
                          )}

                          {visibleColumns.has("createdAt") && (
                            <td className="px-2.5 py-3 text-owner-ink-2">
                              {formatDate(order.createdAt)}
                            </td>
                          )}

                          {visibleColumns.has("documents") && (
                            <td className="px-2.5 py-3">
                              <DocumentButtons order={order} />
                            </td>
                          )}

                          {visibleColumns.has("status") && (
                          <td className="px-2 py-3">
                            {/* Combines what used to be a separate
                                read-only badge + plain <select> into one
                                colored control -- same status info, one
                                element instead of two, still editable
                                inline like before. */}
                            <select
                              value={order.status}
                              disabled={updatingOrderId === order.id}
                              onChange={(event) =>
                                handleStatusChange(
                                  order.id,
                                  event.target.value as OrderStatus,
                                )
                              }
                              title={ORDER_STATUS_LABEL[order.status]}
                              className={[
                                "max-w-[85px] truncate rounded-full border-0 px-2 py-0.5 text-[10.5px] font-bold outline-none disabled:opacity-50",
                                style.bg,
                                style.text,
                              ].join(" ")}
                            >
                              {ORDER_STATUS_VALUES.map((status) => (
                                <option key={status} value={status}>
                                  {ORDER_STATUS_LABEL[status]}
                                </option>
                              ))}
                            </select>
                          </td>
                          )}

                          <td
                            className="px-2.5 py-3"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <div className="relative">
                              {/* color is inline -- see
                                  StudioEntityModal.tsx's palette note. */}
                              <button
                                type="button"
                                onClick={() =>
                                  setActionsMenuForOrderId((current) =>
                                    current === order.id ? null : order.id,
                                  )
                                }
                                aria-label={`การดำเนินการเพิ่มเติมสำหรับออเดอร์ #${order.id}`}
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold hover:bg-owner-plane"
                                style={{ color: "#687292" }}
                              >
                                ⋯
                              </button>

                              {actionsMenuForOrderId === order.id && (
                                <div className="absolute right-0 top-8 z-10 min-w-[160px] rounded-xl border border-owner-border bg-white p-1 shadow-lg">
                                  <button
                                    type="button"
                                    onClick={() => openNotePanel(order)}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-owner-ink hover:bg-owner-plane"
                                  >
                                    📝 หมายเหตุ
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCancelOrder(order)
                                    }
                                    disabled={order.status === "cancelled"}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#D03B3B] hover:bg-owner-plane disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    ✕ ยกเลิกคำสั่งซื้อ
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>

                        {notePanelForOrderId === order.id && (
                          <tr className="border-b border-owner-grid last:border-b-0">
                            <td
                              colSpan={
                                2 +
                                // customerCode no longer renders its own
                                // <td> (folded into the customer cell,
                                // see that cell's own comment) -- must not
                                // count toward the colSpan or the note
                                // panel row would overshoot the real
                                // number of <td>s in the row above it.
                                Array.from(visibleColumns).filter(
                                  (column) => column !== "customerCode",
                                ).length
                              }
                              className="bg-owner-plane px-4 py-3"
                            >
                              <div className="mb-2 text-xs font-medium text-owner-muted">
                                หมายเหตุออเดอร์
                              </div>

                              <textarea
                                value={noteDraft}
                                onChange={(event) =>
                                  setNoteDraft(event.target.value)
                                }
                                rows={3}
                                placeholder="เพิ่มหมายเหตุสำหรับออเดอร์นี้..."
                                className="w-full rounded-xl border border-owner-border bg-white px-3 py-2 text-xs text-owner-ink outline-none placeholder:text-[#9AA5C7]"
                              />

                              <div className="mt-2 flex justify-end gap-2">
                                {/* color is inline -- see
                                    StudioEntityModal.tsx's palette note. */}
                                <button
                                  type="button"
                                  onClick={() => setNotePanelForOrderId(null)}
                                  className="rounded-full border border-owner-border px-3 py-1.5 text-xs font-medium"
                                  style={{ color: "#687292" }}
                                >
                                  ยกเลิก
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSaveNote(order.id)}
                                  disabled={isSavingNote}
                                  className="rounded-full bg-owner-brand px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                                >
                                  {isSavingNote
                                    ? "กำลังบันทึก..."
                                    : "บันทึกหมายเหตุ"}
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}

                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Tablet/mobile equivalent of the table above -- same
                pagedOrders slice, same selectedOrderIds/handlers, just a
                different shape. "เลือกทั้งหมด" here means the exact same
                thing the table header checkbox means: every order
                currently matching the filters (visibleOrders, all pages),
                not just the cards on this page -- same
                allVisibleSelected/toggleSelectAllVisible the table uses,
                not a separate notion. */}
            <div className="space-y-2.5 p-4 lg:hidden">
              <label className="flex items-center gap-2 text-[12px] font-medium text-owner-ink-2">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  aria-label="เลือกออเดอร์ทั้งหมด"
                  className="h-4 w-4 cursor-pointer accent-owner-brand"
                />
                เลือกทั้งหมด
              </label>

              {pagedOrders.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  isSelected={selectedOrderIds.includes(order.id)}
                  onToggleSelect={(checked) =>
                    setSelectedOrderIds((current) =>
                      checked
                        ? [...current, order.id]
                        : current.filter((id) => id !== order.id),
                    )
                  }
                  isUpdatingStatus={updatingOrderId === order.id}
                  onStatusChange={(status) =>
                    handleStatusChange(order.id, status)
                  }
                  isActionsMenuOpen={actionsMenuForOrderId === order.id}
                  onToggleActionsMenu={() =>
                    setActionsMenuForOrderId((current) =>
                      current === order.id ? null : order.id,
                    )
                  }
                  onOpenNotePanel={() => openNotePanel(order)}
                  onCancelOrder={() => void handleCancelOrder(order)}
                  isNotePanelOpen={notePanelForOrderId === order.id}
                  noteDraft={noteDraft}
                  onNoteDraftChange={setNoteDraft}
                  onSaveNote={() => void handleSaveNote(order.id)}
                  isSavingNote={isSavingNote}
                  onCloseNotePanel={() => setNotePanelForOrderId(null)}
                />
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-4 pb-4 text-[12.5px] text-owner-muted">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  แสดง {pageStart + 1}–
                  {Math.min(pageStart + pageSize, visibleOrders.length)} จาก{" "}
                  {visibleOrders.length} รายการ
                </span>

                <label className="flex items-center gap-1.5">
                  แสดงต่อหน้า
                  <select
                    value={pageSize}
                    onChange={(event) => {
                      setPageSize(Number(event.target.value));
                      setPage(1);
                    }}
                    className="rounded-lg border border-owner-border px-1.5 py-0.5 text-owner-ink-2 outline-none"
                  >
                    {[10, 20, 50, 100].map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {pageCount > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-owner-border text-owner-ink-2 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ‹
                  </button>

                  {Array.from({ length: pageCount }, (_, i) => i + 1).map(
                    (pageNumber) => (
                      <button
                        key={pageNumber}
                        type="button"
                        onClick={() => setPage(pageNumber)}
                        className={[
                          "flex h-7 w-7 items-center justify-center rounded-lg border text-[12px] font-semibold",
                          pageNumber === currentPage
                            ? "border-owner-brand bg-owner-brand text-white"
                            : "border-owner-border text-owner-ink-2",
                        ].join(" ")}
                      >
                        {pageNumber}
                      </button>
                    ),
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setPage((p) => Math.min(pageCount, p + 1))
                    }
                    disabled={currentPage === pageCount}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-owner-border text-owner-ink-2 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ›
                  </button>
                </div>
              )}
            </div>
          </>
        )}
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
