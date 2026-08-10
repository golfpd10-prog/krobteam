import type { CustomerChannel } from "@/lib/customer-types";

export const CUSTOMER_CHANNEL_LABELS: Record<CustomerChannel, string> = {
  storefront: "หน้าร้าน",
  line_oa: "LINE OA",
  shopee: "Shopee",
  facebook: "Facebook",
};

export default function CustomerChannelBadge({
  channel,
}: {
  channel: CustomerChannel;
}) {
  return (
    <span className="inline-flex items-center rounded-full bg-owner-plane px-2.5 py-1 text-xs font-semibold text-owner-ink-2">
      {CUSTOMER_CHANNEL_LABELS[channel] ?? "ไม่ระบุ"}
    </span>
  );
}
