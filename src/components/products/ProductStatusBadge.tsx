import type { ProductStatus } from "@/lib/product-types";

const STATUS_STYLES: Record<ProductStatus, string> = {
  good: "bg-owner-good-bg text-[#0a7a0a]",
  neutral: "bg-owner-plane text-owner-ink-2",
  warning: "bg-owner-warning-bg text-[#8a5f00]",
  critical: "bg-owner-critical-bg text-[#a52424]",
};

const STATUS_DOT_STYLES: Record<ProductStatus, string> = {
  good: "bg-owner-good",
  neutral: "bg-owner-muted",
  warning: "bg-owner-warning",
  critical: "bg-owner-critical",
};

export const PRODUCT_STATUS_LABELS: Record<ProductStatus, string> = {
  good: "พร้อมขาย",
  neutral: "ปิดการขาย",
  warning: "ใกล้หมด",
  critical: "หมด",
};

export default function ProductStatusBadge({
  status,
}: {
  status: ProductStatus;
}) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold",
        STATUS_STYLES[status],
      ].join(" ")}
    >
      <span
        className={[
          "h-1.5 w-1.5 rounded-full",
          STATUS_DOT_STYLES[status],
        ].join(" ")}
      />
      {PRODUCT_STATUS_LABELS[status]}
    </span>
  );
}
