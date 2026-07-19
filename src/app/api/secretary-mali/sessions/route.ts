import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

const SECRETARY_MALI_USER_ID = "secretary-mali-owner";
const SECRETARY_MALI_CHANNEL = "secretary_mali";

type SessionSummaryRow = {
  session_id: string;
  started_at: string;
  last_message_at: string;
  message_count: number;
  last_user_message: string | null;
};

function parsePositiveInteger(
  value: string | null,
): number | null {
  if (value === null) {
    return null;
  }

  const normalized = value.trim();

  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);

  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
}

export async function GET(request: NextRequest) {
  try {
    const requestedTenantId = parsePositiveInteger(
      request.nextUrl.searchParams.get("tenantId"),
    );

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

    const result = await db.query<SessionSummaryRow>(
      `
        SELECT
          session_id,
          MIN(created_at) AS started_at,
          MAX(created_at) AS last_message_at,
          COUNT(*)::int AS message_count,
          (
            ARRAY_AGG(user_message ORDER BY created_at DESC)
          )[1] AS last_user_message
        FROM message_logs
        WHERE user_id = $1
          AND channel = $2
          AND tenant_id = (
            SELECT tenant_id FROM tenants WHERE id = $3 LIMIT 1
          )
        GROUP BY session_id
        ORDER BY MAX(created_at) DESC
        LIMIT 50;
      `,
      [SECRETARY_MALI_USER_ID, SECRETARY_MALI_CHANNEL, tenantId],
    );

    return NextResponse.json({
      sessions: result.rows.map((row) => ({
        sessionId: row.session_id,
        startedAt: row.started_at,
        lastMessageAt: row.last_message_at,
        messageCount: row.message_count,
        lastUserMessage: row.last_user_message,
      })),
    });
  } catch (error) {
    console.error(
      "Secretary Mali sessions GET API error:",
      error,
    );

    return NextResponse.json(
      { error: "Database Error" },
      { status: 500 },
    );
  }
}
