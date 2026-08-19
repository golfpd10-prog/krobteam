import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { addCredits, deductCredits } from "@/lib/credits";
import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { generateCharacterSheet } from "@/lib/story-creator";
import { CHARACTER_SHEET_CREDIT_COST } from "@/lib/studio-generation-costs";

export const dynamic = "force-dynamic";

type StudioCharacterRow = {
  id: string;
  name: string;
  description: string | null;
  reference_image_url: string | null;
  character_sheet_url: string | null;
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

function mapRow(row: StudioCharacterRow) {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description,
    referenceImageUrl: row.reference_image_url,
    characterSheetUrl: row.character_sheet_url,
    createdAt: row.created_at,
  };
}

export async function GET(request: NextRequest) {
  const requestedTenantId = parsePositiveInteger(
    request.nextUrl.searchParams.get("tenantId"),
  );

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

  const result = await db.query<StudioCharacterRow>(
    `
      SELECT id, name, description, reference_image_url, character_sheet_url, created_at
      FROM studio_characters
      WHERE tenant_id = $1
      ORDER BY created_at DESC;
    `,
    [tenantId],
  );

  return NextResponse.json({
    characters: result.rows.map(mapRow),
  });
}

export async function POST(request: NextRequest) {
  let body: {
    tenantId?: unknown;
    name?: unknown;
    description?: unknown;
    referenceImageUrl?: unknown;
    characterSheetUrl?: unknown;
    generateSheet?: unknown;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const requestedTenantId = parsePositiveInteger(
    typeof body.tenantId === "number"
      ? String(body.tenantId)
      : typeof body.tenantId === "string"
        ? body.tenantId
        : null,
  );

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

  const name = typeof body.name === "string" ? body.name.trim() : "";

  if (!name) {
    return NextResponse.json(
      { error: "Validation error", message: "name is required" },
      { status: 400 },
    );
  }

  const description =
    typeof body.description === "string" && body.description.trim()
      ? body.description.trim()
      : null;

  const referenceImageUrl =
    typeof body.referenceImageUrl === "string" &&
    body.referenceImageUrl.trim()
      ? body.referenceImageUrl.trim()
      : null;

  // Cap added 2026-08-17 alongside Story mode -- previously unbounded.
  // Story mode's auto-generated character sheets are larger (1-2MB) than
  // typical single-portrait references, so an unbounded library grows
  // faster than it used to. 20 is a generous v1 number, not a measured
  // limit -- revisit if real tenants hit it in normal use.
  const MAX_CHARACTERS_PER_TENANT = 20;

  const countResult = await db.query<{ count: string }>(
    `SELECT count(*) FROM studio_characters WHERE tenant_id = $1;`,
    [tenantId],
  );

  if (Number(countResult.rows[0].count) >= MAX_CHARACTERS_PER_TENANT) {
    return NextResponse.json(
      {
        error: "Limit reached",
        message: `คลังคาแรกเตอร์เต็มแล้ว (สูงสุด ${MAX_CHARACTERS_PER_TENANT} ตัว) กรุณาลบตัวที่ไม่ใช้ก่อนเพิ่มใหม่`,
      },
      { status: 422 },
    );
  }

  const generateSheet = body.generateSheet === true;

  if (generateSheet && !description) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "description is required to generate a character sheet",
      },
      { status: 400 },
    );
  }

  let characterSheetUrl =
    typeof body.characterSheetUrl === "string" &&
    body.characterSheetUrl.trim()
      ? body.characterSheetUrl.trim()
      : null;

  // Credits are checked/deducted BEFORE the AI call, and never after --
  // same rule as every other generation path in this app (see
  // krobstudio/chat/route.ts). Only reached when generateSheet is true --
  // uploading your own image (referenceImageUrl or characterSheetUrl
  // passed directly) stays free, same as it always was.
  if (generateSheet) {
    // See krobstudio/chat/route.ts's own comment on generationAttemptId --
    // same request-scoped charge/refund correlation id, no generation-job
    // table yet (deferred, Owner decision 2026-08-19).
    const generationAttemptId = randomUUID();

    const creditsGranted = await deductCredits(
      tenantId,
      CHARACTER_SHEET_CREDIT_COST,
      "studio_character_sheet",
      null,
      {
        reason: "KrobStudio character sheet generation",
        idempotencyKey: `${generationAttemptId}:charge`,
      },
    );

    if (!creditsGranted) {
      return NextResponse.json(
        {
          error: "Insufficient credits",
          message: `เครดิตไม่พอสำหรับสร้างชีทตัวละคร (ต้องใช้ ${CHARACTER_SHEET_CREDIT_COST} เครดิต) กรุณาเติมเครดิตก่อนนะคะ`,
        },
        { status: 402 },
      );
    }

    try {
      const generated = await generateCharacterSheet({
        tenantId,
        name,
        description: description as string,
      });

      characterSheetUrl = generated.url;
    } catch (error) {
      // Policy A (Owner decision, 2026-08-19) -- full refund on failure,
      // tagged 'generation_refund' now instead of 'manual_adjustment'.
      await addCredits(tenantId, CHARACTER_SHEET_CREDIT_COST, "generation_refund", {
        reason: `KrobStudio character sheet generation failed: ${error instanceof Error ? error.message : String(error)}`,
        idempotencyKey: `${generationAttemptId}:refund`,
      });

      console.error("studio characters: character sheet generation failed", error);

      return NextResponse.json(
        {
          error: "Generation failed",
          message:
            "สร้างชีทตัวละครไม่สำเร็จ ระบบคืนเครดิตให้แล้ว ลองใหม่อีกครั้งได้เลยค่ะ",
        },
        { status: 502 },
      );
    }
  }

  const inserted = await db.query<StudioCharacterRow>(
    `
      INSERT INTO studio_characters (
        tenant_id, name, description, reference_image_url, character_sheet_url
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id, name, description, reference_image_url, character_sheet_url, created_at;
    `,
    [tenantId, name, description, referenceImageUrl, characterSheetUrl],
  );

  return NextResponse.json(
    { character: mapRow(inserted.rows[0]) },
    { status: 201 },
  );
}
