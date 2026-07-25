import { NextRequest, NextResponse } from "next/server";

import { parseCustomerInput, type CustomerInput } from "@/lib/customer-types";
import { createCustomersBulk } from "@/lib/owner-customers";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

const MAX_ROWS_PER_IMPORT = 1000;

type ImportRequestBody = {
  tenantId?: unknown;
  rows?: unknown;
};

// Body is a pre-parsed array of raw row objects, not raw CSV text --
// CustomerImportForm already parsed + previewed the file client-side (see
// customer-csv.ts) so the Owner can see/fix bad rows before submitting.
// This route re-runs parseCustomerInput itself rather than trusting the
// client's own validation pass, then inserts only the rows that are valid
// server-side too.
export async function POST(request: NextRequest) {
  let body: ImportRequestBody;

  try {
    body = (await request.json()) as ImportRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Validation error", message: "Invalid JSON body" },
      { status: 400 },
    );
  }

  const requestedTenantId =
    typeof body.tenantId === "number" ? body.tenantId : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(
      requestedTenantId,
    );
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  if (!Array.isArray(body.rows) || body.rows.length === 0) {
    return NextResponse.json(
      { error: "Validation error", message: "ไม่มีข้อมูลให้นำเข้า" },
      { status: 400 },
    );
  }

  if (body.rows.length > MAX_ROWS_PER_IMPORT) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `นำเข้าได้ครั้งละไม่เกิน ${MAX_ROWS_PER_IMPORT} รายการ`,
      },
      { status: 400 },
    );
  }

  const errors: { rowNumber: number; message: string }[] = [];
  const validInputs: {
    rowNumber: number;
    input: CustomerInput;
  }[] = [];

  body.rows.forEach((rawRow, index) => {
    const rowNumber =
      rawRow &&
      typeof rawRow === "object" &&
      typeof (rawRow as Record<string, unknown>).rowNumber === "number"
        ? (rawRow as Record<string, unknown>).rowNumber as number
        : index + 1;

    if (!rawRow || typeof rawRow !== "object") {
      errors.push({ rowNumber, message: "รูปแบบข้อมูลไม่ถูกต้อง" });
      return;
    }

    const parsed = parseCustomerInput(
      rawRow as Record<string, unknown>,
    );

    if (typeof parsed === "string") {
      errors.push({ rowNumber, message: parsed });
      return;
    }

    validInputs.push({ rowNumber, input: parsed });
  });

  const imported = await createCustomersBulk(
    tenantId,
    validInputs.map((entry) => entry.input),
  );

  return NextResponse.json({
    ok: true,
    importedCount: imported.length,
    failedCount: errors.length,
    errors,
  });
}
