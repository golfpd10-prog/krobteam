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
};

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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const CUSTOMER_COLUMNS = `
  id, tenant_id, name, channel, email, phone, note, created_at, updated_at
`;

export async function listCustomers(
  tenantId: number,
): Promise<Customer[]> {
  const result = await db.query<CustomerRow>(
    `
      SELECT ${CUSTOMER_COLUMNS}
      FROM customers
      WHERE tenant_id = $1
      ORDER BY created_at DESC;
    `,
    [tenantId],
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
