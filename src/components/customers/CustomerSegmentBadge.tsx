import {
  CUSTOMER_SEGMENT_LABEL,
  type CustomerSegment,
} from "@/lib/customer-types";

// Colors match the mockup's segment-badge exactly (live-verified computed
// styles, 2026-08-07): returning = blue-gray, new = purple. "none" isn't in
// the mockup's own 4-segment set (VIP is, but no VIP mechanism exists here
// -- see customer-types.ts's CustomerSegment comment) -- reuses the
// mockup's own neutral "no activity yet" tone (.segment-badge.lead) instead
// of inventing a new gray.
const SEGMENT_STYLE: Record<
  CustomerSegment,
  { bg: string; text: string }
> = {
  returning: { bg: "#E0EAF1", text: "#4D6F8A" },
  new: { bg: "#EEE3F2", text: "#755985" },
  none: { bg: "#EAE8E3", text: "#777870" },
};

export default function CustomerSegmentBadge({
  segment,
}: {
  segment: CustomerSegment;
}) {
  const style = SEGMENT_STYLE[segment];

  return (
    <span
      className="inline-flex w-fit items-center rounded-full px-2.5 py-1 text-xs font-semibold"
      style={{ background: style.bg, color: style.text }}
    >
      {CUSTOMER_SEGMENT_LABEL[segment]}
    </span>
  );
}
