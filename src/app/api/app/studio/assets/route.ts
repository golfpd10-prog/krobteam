import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type StudioAssetRow = {
  id: string;
  type: "image" | "video";
  file_url: string;
  source: "chat" | "upload";
  prompt_used: string | null;
  character_ref_id: string | null;
  product_ref_id: string | null;
  created_at: string;
};

function parsePositiveInteger(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const requestedTenantId = parsePositiveInteger(
    searchParams.get("tenantId"),
  );
  const typeFilter = searchParams.get("type");

  if (
    typeFilter !== null &&
    typeFilter !== "image" &&
    typeFilter !== "video"
  ) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "type must be 'image' or 'video'",
      },
      { status: 400 },
    );
  }

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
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

  const result = await db.query<StudioAssetRow>(
    `
      SELECT id, type, file_url, source, prompt_used,
             character_ref_id, product_ref_id, created_at
      FROM studio_assets
      WHERE tenant_id = $1
        AND ($2::varchar IS NULL OR type = $2)
      ORDER BY created_at DESC
      LIMIT 200;
    `,
    [tenantId, typeFilter],
  );

  return NextResponse.json({
    assets: result.rows.map((row) => ({
      id: Number(row.id),
      type: row.type,
      fileUrl: row.file_url,
      source: row.source,
      promptUsed: row.prompt_used,
      characterRefId: row.character_ref_id
        ? Number(row.character_ref_id)
        : null,
      productRefId: row.product_ref_id
        ? Number(row.product_ref_id)
        : null,
      createdAt: row.created_at,
    })),
  });
}
