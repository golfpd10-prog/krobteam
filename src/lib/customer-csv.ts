// Client-safe CSV parsing for the customer bulk-import flow (no @/lib/db
// import -- both CustomerImportForm's client-side preview and the
// /api/app/customers/import route's server-side re-validation import this
// same module so a row that previews as valid can never disagree with
// what actually gets inserted).
import {
  CUSTOMER_CHANNEL_VALUES,
  parseCustomerInput,
  type CustomerChannel,
  type CustomerInput,
} from "@/lib/customer-types";

const CHANNEL_LABEL_ALIASES: Record<string, CustomerChannel> = {
  "หน้าร้าน": "storefront",
  storefront: "storefront",
  store: "storefront",
  "line oa": "line_oa",
  "line_oa": "line_oa",
  line: "line_oa",
  "ไลน์": "line_oa",
  "ไลน์ oa": "line_oa",
  shopee: "shopee",
  "ช้อปปี้": "shopee",
  facebook: "facebook",
  fb: "facebook",
  "เฟซบุ๊ก": "facebook",
  "เฟสบุ๊ค": "facebook",
};

function resolveChannel(rawValue: string | undefined): unknown {
  const normalized = (rawValue ?? "").trim().toLowerCase();

  if (!normalized) {
    // No channel column, or blank cell -- storefront is CustomerForm's own
    // default for a manually-added customer, so an imported row with no
    // channel specified gets the same default rather than failing to
    // import over a field most CSV exports (POS/spreadsheet) won't have.
    return "storefront";
  }

  if (
    CUSTOMER_CHANNEL_VALUES.includes(normalized as CustomerChannel)
  ) {
    return normalized;
  }

  return CHANNEL_LABEL_ALIASES[normalized] ?? rawValue;
}

const HEADER_ALIASES: Record<string, keyof CustomerInput> = {
  name: "name",
  "ชื่อ": "name",
  "ชื่อลูกค้า": "name",
  channel: "channel",
  "ช่องทาง": "channel",
  email: "email",
  "อีเมล": "email",
  "อีเมล์": "email",
  phone: "phone",
  "เบอร์โทร": "phone",
  "เบอร์โทรศัพท์": "phone",
  "โทรศัพท์": "phone",
  note: "note",
  "โน้ต": "note",
  "หมายเหตุ": "note",
};

// Minimal RFC4180-ish parser: quoted fields (","," and newlines inside
// quotes, "" as an escaped quote), \r\n or \n line endings. No streaming --
// customer lists small enough to paste into a spreadsheet are small enough
// to hold in memory as one string.
export function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") {
        i++;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((parsedRow) =>
    parsedRow.some((cell) => cell.trim().length > 0),
  );
}

export type CustomerCsvRow = {
  rowNumber: number;
  // Original cell text, for the preview table.
  raw: Record<string, string>;
  // Channel-resolved (Thai/alias labels mapped to the enum) -- this is
  // what actually gets validated by parseCustomerInput below, and what the
  // client must submit back to the import API, not `raw`. Submitting
  // `raw` instead would send "หน้าร้าน" to a server-side isCustomerChannel
  // check that only accepts the enum value, failing a row the preview
  // just showed as valid.
  body: Record<string, unknown>;
  result: CustomerInput | string;
};

// Parses raw CSV text into per-row validation results using the exact
// same parseCustomerInput rules the manual-add form's API route runs --
// see that function's comment.
export function parseCustomerCsv(text: string): {
  rows: CustomerCsvRow[];
  headerError: string | null;
} {
  const table = parseCsvText(text);

  if (table.length === 0) {
    return { rows: [], headerError: "ไฟล์ว่างเปล่า" };
  }

  const [headerRow, ...dataRows] = table;
  const fieldByColumn = headerRow.map(
    (header) => HEADER_ALIASES[header.trim().toLowerCase()] ?? null,
  );

  if (!fieldByColumn.includes("name")) {
    return {
      rows: [],
      headerError:
        'ไม่พบคอลัมน์ชื่อลูกค้า (ตั้งชื่อหัวคอลัมน์ว่า "name" หรือ "ชื่อ")',
    };
  }

  const rows: CustomerCsvRow[] = dataRows.map((cells, index) => {
    const raw: Record<string, string> = {};
    const body: Record<string, unknown> = {};

    fieldByColumn.forEach((field, columnIndex) => {
      const value = (cells[columnIndex] ?? "").trim();

      if (!field) {
        return;
      }

      raw[field] = value;

      body[field] =
        field === "channel" ? resolveChannel(value) : value;
    });

    return {
      rowNumber: index + 2, // +1 for header row, +1 for 1-indexing
      raw,
      body,
      result: parseCustomerInput(body),
    };
  });

  return { rows, headerError: null };
}
