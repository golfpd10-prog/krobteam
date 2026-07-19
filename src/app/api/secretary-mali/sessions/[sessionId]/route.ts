import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

const SECRETARY_MALI_USER_ID = "secretary-mali-owner";
const SECRETARY_MALI_CHANNEL = "secretary_mali";

type PageProps = {
  params: Promise<{
    sessionId: string;
  }>;
};

type MessageRow = {
  user_message: string | null;
  ai_message: string | null;
  created_at: string;
  metadata: unknown | null;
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

function isValidSessionId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

// Mirrors the redaction in POST /api/secretary-mali/chat -- the chat UI
// already hides these fields from render for an Owner session, but a
// resumed session's stored metadata is a live, inspectable network
// response regardless of what the calling UI renders.
const OWNER_REDACTED_METADATA_KEYS = new Set([
  "model",
  "totalTokens",
  "processingTimeMs",
  "marketingWorkflow",
  "citations",
]);

function redactMetadataForOwner(metadata: unknown): unknown {
  if (typeof metadata !== "object" || metadata === null) {
    return metadata;
  }

  return Object.fromEntries(
    Object.entries(metadata as Record<string, unknown>).filter(
      ([key]) => !OWNER_REDACTED_METADATA_KEYS.has(key),
    ),
  );
}

export async function GET(
  request: NextRequest,
  { params }: PageProps,
) {
  try {
    const { sessionId } = await params;

    if (!isValidSessionId(sessionId)) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "sessionId must be a valid UUID",
        },
        { status: 400 },
      );
    }

    const requestedTenantId = parsePositiveInteger(
      request.nextUrl.searchParams.get("tenantId"),
    );

    let tenantId: number;
    let isOwnerSession: boolean;

    try {
      const resolved = await resolveAuthorizedTenantId(
        requestedTenantId,
      );
      tenantId = resolved.tenantId;
      isOwnerSession = resolved.user.role === "owner";
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        return NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        );
      }
      throw scopeError;
    }

    const result = await db.query<MessageRow>(
      `
        SELECT
          user_message,
          ai_message,
          created_at,
          metadata
        FROM message_logs
        WHERE session_id = $1::uuid
          AND user_id = $2
          AND channel = $3
          AND tenant_id = (
            SELECT tenant_id FROM tenants WHERE id = $4 LIMIT 1
          )
        ORDER BY created_at ASC, id ASC;
      `,
      [
        sessionId,
        SECRETARY_MALI_USER_ID,
        SECRETARY_MALI_CHANNEL,
        tenantId,
      ],
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        { error: "Session not found" },
        { status: 404 },
      );
    }

    return NextResponse.json({
      sessionId,
      messages: result.rows.map((row) => ({
        userMessage: row.user_message,
        aiMessage: row.ai_message,
        createdAt: row.created_at,
        metadata: isOwnerSession
          ? redactMetadataForOwner(row.metadata)
          : row.metadata,
      })),
    });
  } catch (error) {
    console.error(
      "Secretary Mali session detail GET API error:",
      error,
    );

    return NextResponse.json(
      { error: "Database Error" },
      { status: 500 },
    );
  }
}
