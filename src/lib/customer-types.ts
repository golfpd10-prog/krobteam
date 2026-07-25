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
  createdAt: string;
  updatedAt: string;
};
