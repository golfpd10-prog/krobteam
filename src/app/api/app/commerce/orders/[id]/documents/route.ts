import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { isDocType } from "@/lib/commerce-types";
import { fetchOrderDocument, isSupportedDocType } from "@/lib/lazada-order-documents";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

async function resolveOrderTenantId(
  orderId: number,
): Promise<number | null> {
  const result = await db.query<{ tenant_id: string }>(
    `SELECT tenant_id FROM orders WHERE id = $1;`,
    [orderId],
  );

  const row = result.rows[0];

  return row ? Number(row.tenant_id) : null;
}

type FetchDocumentBody = {
  docType?: unknown;
};

// POST, not GET -- the first call for a given order+docType does real
// work (a live Lazada call, a file write), not a pure read; later calls
// hit the orders.issued_documents cache instead (see
// lazada-order-documents.ts's fetchOrderDocument).
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const orderId = parsePositiveInteger(id);

  if (orderId === null) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const orderTenantId = await resolveOrderTenantId(orderId);

  if (orderTenantId === null) {
    return NextResponse.json({ error: "ไม่พบออเดอร์นี้" }, { status: 404 });
  }

  try {
    await assertTenantAccessible(orderTenantId);
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  let body: FetchDocumentBody;

  try {
    body = (await request.json()) as FetchDocumentBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  if (!isDocType(body.docType) || !isSupportedDocType(body.docType)) {
    return NextResponse.json(
      { error: "ประเภทเอกสารนี้ยังไม่รองรับ" },
      { status: 400 },
    );
  }

  const result = await fetchOrderDocument(orderTenantId, orderId, body.docType);

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 502 });
  }

  return NextResponse.json({ url: result.url, cached: result.cached });
}
