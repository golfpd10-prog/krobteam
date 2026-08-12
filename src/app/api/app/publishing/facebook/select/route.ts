import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { debugToken } from "@/lib/facebook-graph";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { PENDING_CONNECTION_COOKIE_NAME } from "@/lib/publishing-pending-connection";
import { decryptToken } from "@/lib/token-encryption";

export const dynamic = "force-dynamic";

// Our own retention policy (matches TikTok/Lazada/Shopee) for the common
// case where Facebook reports a Page token as non-expiring
// (debug_token's expires_at: 0) -- Page tokens derived from a long-lived
// user token behave this way in practice.
const DEFAULT_TOKEN_LIFETIME_DAYS = 365;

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
      { error: "Please select at least 1 Page" },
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
          "Your connection session expired or is invalid. Please start connecting again.",
      },
      { status: 410 },
    );
  }

  const selectedPages = pending.pages_json.filter(
    (page) => requestedPageIds.includes(page.pageId),
  );

  if (selectedPages.length === 0) {
    return NextResponse.json(
      { error: "None of the selected Pages were found in the fetched list" },
      { status: 400 },
    );
  }

  const now = new Date();
  const defaultExpiresAt = new Date(
    now.getTime() +
      DEFAULT_TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000,
  );

  for (const page of selectedPages) {
    // Facebook's own expiry if it reports one (rare for Page tokens
    // derived from a long-lived user token); otherwise our 365-day
    // policy. A debug_token failure (rate limit, transient error) should
    // never block connecting a Page the Owner just approved -- fall back
    // to the policy default and let the next daily sweep re-evaluate.
    let expiresAt = defaultExpiresAt;

    try {
      const plaintext = decryptToken(
        page.accessTokenCiphertext,
        page.accessTokenIv,
      );

      const debugInfo = await debugToken(plaintext);

      if (debugInfo.expiresAt) {
        expiresAt = debugInfo.expiresAt;
      }
    } catch (error) {
      console.error(
        `debug_token check failed for page ${page.pageId}, falling back to the ${DEFAULT_TOKEN_LIFETIME_DAYS}-day policy default:`,
        error,
      );
    }

    await db.query(
      `
        INSERT INTO social_accounts (
          tenant_id, platform, page_id, page_name,
          access_token_ciphertext, access_token_iv, connected_by,
          expires_at, last_validated_at, status
        )
        VALUES ($1, 'facebook', $2, $3, $4, $5, $6, $7, $8, 'active')
        ON CONFLICT (tenant_id, platform, page_id)
        DO UPDATE SET
          page_name = EXCLUDED.page_name,
          access_token_ciphertext = EXCLUDED.access_token_ciphertext,
          access_token_iv = EXCLUDED.access_token_iv,
          connected_by = EXCLUDED.connected_by,
          expires_at = EXCLUDED.expires_at,
          last_validated_at = EXCLUDED.last_validated_at,
          status = 'active',
          updated_at = NOW();
      `,
      [
        tenantId,
        page.pageId,
        page.pageName,
        page.accessTokenCiphertext,
        page.accessTokenIv,
        userId,
        expiresAt,
        now,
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
