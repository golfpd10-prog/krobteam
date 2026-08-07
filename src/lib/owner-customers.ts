import { db } from "@/lib/db";
import type {
  Customer,
  CustomerChannel,
  CustomerInput,
} from "@/lib/customer-types";

// Re-exported so existing server-side importers don't need to know these
// moved -- only Client Components must import from @/lib/customer-types
// directly (see that file's comment for why).
export {
  CUSTOMER_CHANNEL_VALUES,
  isCustomerChannel,
  parseCustomerInput,
  type Customer,
  type CustomerChannel,
  type CustomerInput,
} from "@/lib/customer-types";

type CustomerRow = {
  id: string;
  tenant_id: string;
  name: string;
  channel: CustomerChannel;
  email: string | null;
  phone: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
  order_count: number | string;
  total_spend: number | string | null;
};

// Statuses that represent real, collected revenue -- see Customer.totalSpend's
// comment in customer-types.ts. Kept as its own list (not imported from
// marketplace-types.ts's OrderStatus) since this file must stay independent
// of the Marketplace department -- a tenant on a plan without Marketplace
// still has this customers page, and orders.status values are plain TEXT,
// not an enum this file needs to import to filter on.
const SPEND_QUALIFYING_STATUSES = [
  "to_print",
  "awaiting_pickup",
  "in_transit",
  "delivered",
  "completed",
  "paused",
];

// No POS/sales-channel integration exists, so there is no independently
// generated customer code -- deriving "CUS-0042" from the row's own id
// keeps it unique for free and avoids a second write/round-trip on create.
export function customerCode(id: number): string {
  return `CUS-${String(id).padStart(4, "0")}`;
}

function mapRow(row: CustomerRow): Customer {
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    code: customerCode(Number(row.id)),
    name: row.name,
    channel: row.channel,
    email: row.email,
    phone: row.phone,
    note: row.note,
    orderCount: Number(row.order_count),
    totalSpend: row.total_spend == null ? 0 : Number(row.total_spend),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// order_count included so createCustomer/createCustomersBulk's RETURNING
// still satisfies mapRow -- a freshly-inserted customer is always 0 (the
// column's default), and total_spend is correctly left absent from these
// two (mapRow treats a missing/null total_spend as 0), since a brand-new
// customer cannot have any qualifying orders yet.
const CUSTOMER_COLUMNS = `
  id, tenant_id, name, channel, email, phone, note, created_at, updated_at,
  order_count
`;

export async function listCustomers(
  tenantId: number,
): Promise<Customer[]> {
  const result = await db.query<CustomerRow>(
    `
      SELECT
        customers.id, customers.tenant_id, customers.name, customers.channel,
        customers.email, customers.phone, customers.note,
        customers.created_at, customers.updated_at,
        customers.order_count,
        spend.total_spend
      FROM customers
      LEFT JOIN (
        SELECT customer_id, SUM(total_amount) AS total_spend
        FROM orders
        WHERE status = ANY($2::text[])
        GROUP BY customer_id
      ) spend ON spend.customer_id = customers.id
      WHERE customers.tenant_id = $1
      ORDER BY customers.created_at DESC;
    `,
    [tenantId, SPEND_QUALIFYING_STATUSES],
  );

  return result.rows.map(mapRow);
}

export async function createCustomer(
  tenantId: number,
  input: CustomerInput,
): Promise<Customer> {
  const result = await db.query<CustomerRow>(
    `
      INSERT INTO customers (tenant_id, name, channel, email, phone, note)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING ${CUSTOMER_COLUMNS};
    `,
    [
      tenantId,
      input.name,
      input.channel,
      input.email,
      input.phone,
      input.note,
    ],
  );

  return mapRow(result.rows[0]);
}

// Bulk path for CSV import (see /api/app/customers/import) -- one INSERT
// with a VALUES row per customer instead of one round-trip per row, so
// importing a few hundred customers doesn't mean a few hundred sequential
// queries. Every row was already validated client-side by the same
// parseCustomerInput used here, but this is the server's own re-validation
// pass (never trust the client) -- see the API route.
export async function createCustomersBulk(
  tenantId: number,
  inputs: CustomerInput[],
): Promise<Customer[]> {
  if (inputs.length === 0) {
    return [];
  }

  const values: unknown[] = [tenantId];
  const rowPlaceholders = inputs.map((input, index) => {
    const base = index * 5 + 2;
    values.push(
      input.name,
      input.channel,
      input.email,
      input.phone,
      input.note,
    );

    return `($1, $${base}, $${base + 1}, $${base + 2}, $${base + 3}, $${base + 4})`;
  });

  const result = await db.query<CustomerRow>(
    `
      INSERT INTO customers (tenant_id, name, channel, email, phone, note)
      VALUES ${rowPlaceholders.join(", ")}
      RETURNING ${CUSTOMER_COLUMNS};
    `,
    values,
  );

  return result.rows.map(mapRow);
}
