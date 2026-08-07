// Client-safe customer types/constants -- mirrors product-types.ts: no
// import of @/lib/db (or anything that pulls in `pg`), since Client
// Components (CustomerForm.tsx, CustomerList.tsx) import from here.
export type CustomerChannel =
  | "storefront"
  | "line_oa"
  | "shopee"
  | "facebook";

export const CUSTOMER_CHANNEL_VALUES: CustomerChannel[] = [
  "storefront",
  "line_oa",
  "shopee",
  "facebook",
];

export function isCustomerChannel(
  value: unknown,
): value is CustomerChannel {
  return (
    typeof value === "string" &&
    CUSTOMER_CHANNEL_VALUES.includes(value as CustomerChannel)
  );
}

export type Customer = {
  id: number;
  tenantId: number;
  code: string;
  name: string;
  channel: CustomerChannel;
  email: string | null;
  phone: string | null;
  note: string | null;
  // Real, maintained column (see 20260804_alter_customers_marketplace_fields.sql
  // -- incremented in marketplace.ts on every order match/create, not
  // computed here). orderCount === 1 is already this codebase's established
  // "new customer" signal (marketplace.ts's isNewCustomer) -- deriveCustomerSegment
  // below reuses that exact threshold rather than inventing a second one.
  orderCount: number;
  // Sum of orders.total_amount for statuses that represent real, collected
  // revenue (to_print/awaiting_pickup/in_transit/delivered/completed/paused)
  // -- unpaid/failed/cancelled/returned orders are excluded so this never
  // overstates what a customer has actually paid. 0 for a customer with no
  // qualifying orders, not null -- there's nothing to distinguish "spent
  // nothing" from "no orders yet" for this figure specifically.
  totalSpend: number;
  createdAt: string;
  updatedAt: string;
};

// No VIP tier exists anywhere in this codebase (no tag/flag column, no
// spend-based tier logic) -- deliberately not invented here. "new" mirrors
// marketplace.ts's isNewCustomer (orderCount === 1) exactly, so a customer
// reads as "new" the same way in both places rather than two slightly
// different definitions drifting apart.
export type CustomerSegment = "none" | "new" | "returning";

export const CUSTOMER_SEGMENT_VALUES: CustomerSegment[] = [
  "none",
  "new",
  "returning",
];

export const CUSTOMER_SEGMENT_LABEL: Record<CustomerSegment, string> = {
  none: "ยังไม่ซื้อ",
  new: "ลูกค้าใหม่",
  returning: "ลูกค้าประจำ",
};

export function deriveCustomerSegment(orderCount: number): CustomerSegment {
  if (orderCount <= 0) {
    return "none";
  }

  return orderCount === 1 ? "new" : "returning";
}

export type CustomerInput = {
  name: string;
  channel: CustomerChannel;
  email: string | null;
  phone: string | null;
  note: string | null;
};

const MAX_NAME_LENGTH = 200;
const MAX_EMAIL_LENGTH = 200;
const MAX_PHONE_LENGTH = 40;
const MAX_NOTE_LENGTH = 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Shared between the manual-add form's server-side validation and the CSV
// import flow's client-side preview (see customer-csv.ts) -- both need the
// exact same rules so a row that previews as valid never turns out to fail
// once actually submitted, and vice versa.
export function parseCustomerInput(
  body: Record<string, unknown>,
): CustomerInput | string {
  const name =
    typeof body.name === "string" ? body.name.trim() : "";
  const email =
    typeof body.email === "string" && body.email.trim().length > 0
      ? body.email.trim()
      : null;
  const phone =
    typeof body.phone === "string" && body.phone.trim().length > 0
      ? body.phone.trim()
      : null;
  const note =
    typeof body.note === "string" && body.note.trim().length > 0
      ? body.note.trim()
      : null;

  if (!name || name.length > MAX_NAME_LENGTH) {
    return "กรุณาระบุชื่อลูกค้า (ไม่เกิน 200 ตัวอักษร)";
  }

  if (!isCustomerChannel(body.channel)) {
    return "กรุณาเลือกช่องทาง";
  }

  if (email && (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email))) {
    return "อีเมลไม่ถูกต้อง";
  }

  if (phone && phone.length > MAX_PHONE_LENGTH) {
    return "เบอร์โทรยาวเกินไป";
  }

  if (note && note.length > MAX_NOTE_LENGTH) {
    return "โน้ตยาวเกินไป (ไม่เกิน 1000 ตัวอักษร)";
  }

  return {
    name,
    channel: body.channel,
    email,
    phone,
    note,
  };
}
