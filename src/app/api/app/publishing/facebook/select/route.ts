import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { PENDING_CONNECTION_COOKIE_NAME } from "@/lib/publishing-pending-connection";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type PendingPageRecord = {
  pageId: string;
  pageName: string;
  accessTokenCiphertext: string;
  accessTokenIv: string;
};

type PendingConnectionRow = {
  id: string;
  pages_json: PendingPageRecord[];
};

async function loadPendingConnection(
  request: NextRequest,
  tenantId: number,
): Promise<PendingConnectionRow | null> {
  const selectionToken = request.cookies.get(
    PENDING_CONNECTION_COOKIE_NAME,
  )?.value;

  if (!selectionToken) {
    return null;
  }

  const result = await db.query<PendingConnectionRow>(
    `
      SELECT id, pages_json
      FROM facebook_pending_connections
      WHERE selection_token = $1
        AND tenant_id = $2
        AND expires_at > NOW();
    `,
    [selectionToken, tenantId],
  );

  return result.rows[0] ?? null;
}

export async function POST(request: NextRequest) {
  let tenantId: number;
  let userId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
    tenantId = resolved.tenantId;
    userId = resolved.user.id;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  let body: { pageIds?: unknown };

  try {
    body = (await request.json()) as {
      pageIds?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body" },
      { status: 400 },
    );
  }

  const requestedPageIds = Array.isArray(body.pageIds)
    ? body.pageIds.filter(
        (id): id is string => typeof id === "string",
      )
    : [];

  if (requestedPageIds.length === 0) {
    return NextResponse.json(
      { error: "กรุณาเลือกอย่างน้อย 1 Page" },
      { status: 400 },
    );
  }

  const pending = await loadPendingConnection(
    request,
    tenantId,
  );

  if (!pending) {
    return NextResponse.json(
      {
        error:
          "เซสชันเชื่อมต่อหมดอายุหรือไม่ถูกต้อง กรุณาเริ่มเชื่อมต่อใหม่",
      },
      { status: 410 },
    );
  }

  const selectedPages = pending.pages_json.filter(
    (page) => requestedPageIds.includes(page.pageId),
  );

  if (selectedPages.length === 0) {
    return NextResponse.json(
      { error: "ไม่พบ Page ที่เลือกในรายการที่ดึงมา" },
      { status: 400 },
    );
  }

  for (const page of selectedPages) {
    await db.query(
      `
        INSERT INTO social_accounts (
          tenant_id, platform, page_id, page_name,
          access_token_ciphertext, access_token_iv, connected_by
        )
        VALUES ($1, 'facebook', $2, $3, $4, $5, $6)
        ON CONFLICT (tenant_id, platform, page_id)
        DO UPDATE SET
          page_name = EXCLUDED.page_name,
          access_token_ciphertext = EXCLUDED.access_token_ciphertext,
          access_token_iv = EXCLUDED.access_token_iv,
          connected_by = EXCLUDED.connected_by,
          updated_at = NOW();
      `,
      [
        tenantId,
        page.pageId,
        page.pageName,
        page.accessTokenCiphertext,
        page.accessTokenIv,
        userId,
      ],
    );
  }

  await db.query(
    `DELETE FROM facebook_pending_connections WHERE id = $1;`,
    [pending.id],
  );

  const response = NextResponse.json({
    connectedCount: selectedPages.length,
  });

  response.cookies.delete(PENDING_CONNECTION_COOKIE_NAME);

  return response;
}

export async function DELETE(request: NextRequest) {
  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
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

  const selectionToken = request.cookies.get(
    PENDING_CONNECTION_COOKIE_NAME,
  )?.value;

  if (selectionToken) {
    await db.query(
      `
        DELETE FROM facebook_pending_connections
        WHERE selection_token = $1 AND tenant_id = $2;
      `,
      [selectionToken, tenantId],
    );
  }

  const response = NextResponse.json({ ok: true });

  response.cookies.delete(PENDING_CONNECTION_COOKIE_NAME);

  return response;
}
