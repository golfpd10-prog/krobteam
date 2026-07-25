import { db } from "@/lib/db";
import {
  isCustomerChannel,
  type Customer,
  type CustomerChannel,
} from "@/lib/customer-types";

// Re-exported so existing server-side importers don't need to know these
// moved -- only Client Components must import from @/lib/customer-types
// directly (see that file's comment for why).
export {
  CUSTOMER_CHANNEL_VALUES,
  isCustomerChannel,
  type Customer,
  type CustomerChannel,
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

export type CustomerInput = {
  name: string;
  channel: CustomerChannel;
  email: string | null;
  phone: string | null;
  note: string | null;
};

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

const MAX_NAME_LENGTH = 200;
const MAX_EMAIL_LENGTH = 200;
const MAX_PHONE_LENGTH = 40;
const MAX_NOTE_LENGTH = 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
