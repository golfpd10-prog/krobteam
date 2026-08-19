import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

import { addCredits, deductCredits } from "@/lib/credits";
import { db } from "@/lib/db";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";
import { generateCharacterSheet } from "@/lib/story-creator";
import { CHARACTER_SHEET_CREDIT_COST } from "@/lib/studio-generation-costs";

export const dynamic = "force-dynamic";

type StudioCharacterRow = {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  reference_image_url: string | null;
  character_sheet_url: string | null;
  created_at: string;
};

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

async function loadCharacter(
  id: number,
): Promise<StudioCharacterRow | null> {
  const result = await db.query<StudioCharacterRow>(
    `
      SELECT id, tenant_id, name, description, reference_image_url, character_sheet_url, created_at
      FROM studio_characters
      WHERE id = $1
      LIMIT 1;
    `,
    [id],
  );

  return result.rows[0] ?? null;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: idParam } = await params;
  const id = Number(idParam);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return NextResponse.json(
      { error: "Invalid character id" },
      { status: 400 },
    );
  }

  const character = await loadCharacter(id);

  if (!character) {
    return NextResponse.json(
      { error: "Character not found" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(Number(character.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  let body: {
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

  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim()
      : character.name;

  const description =
    body.description === undefined
      ? character.description
      : typeof body.description === "string" && body.description.trim()
        ? body.description.trim()
        : null;

  const referenceImageUrl =
    body.referenceImageUrl === undefined
      ? character.reference_image_url
      : typeof body.referenceImageUrl === "string" &&
          body.referenceImageUrl.trim()
        ? body.referenceImageUrl.trim()
        : null;

  let characterSheetUrl =
    body.characterSheetUrl === undefined
      ? character.character_sheet_url
      : typeof body.characterSheetUrl === "string" &&
          body.characterSheetUrl.trim()
        ? body.characterSheetUrl.trim()
        : null;

  const generateSheet = body.generateSheet === true;

  if (generateSheet) {
    if (!description) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "description is required to generate a character sheet",
        },
        { status: 400 },
      );
    }

    // See krobstudio/chat/route.ts's own comment on generationAttemptId --
    // same request-scoped charge/refund correlation id, no generation-job
    // table yet (deferred, Owner decision 2026-08-19).
    const generationAttemptId = randomUUID();

    const creditsGranted = await deductCredits(
      Number(character.tenant_id),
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
        tenantId: Number(character.tenant_id),
        name,
        description,
      });

      characterSheetUrl = generated.url;
    } catch (error) {
      // Policy A (Owner decision, 2026-08-19) -- full refund on failure,
      // tagged 'generation_refund' now instead of 'manual_adjustment'.
      await addCredits(
        Number(character.tenant_id),
        CHARACTER_SHEET_CREDIT_COST,
        "generation_refund",
        {
          reason: `KrobStudio character sheet generation failed: ${error instanceof Error ? error.message : String(error)}`,
          idempotencyKey: `${generationAttemptId}:refund`,
        },
      );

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

  const updated = await db.query<StudioCharacterRow>(
    `
      UPDATE studio_characters
      SET name = $2, description = $3, reference_image_url = $4, character_sheet_url = $5
      WHERE id = $1
      RETURNING id, tenant_id, name, description, reference_image_url, character_sheet_url, created_at;
    `,
    [id, name, description, referenceImageUrl, characterSheetUrl],
  );

  return NextResponse.json({ character: mapRow(updated.rows[0]) });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: idParam } = await params;
  const id = Number(idParam);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return NextResponse.json(
      { error: "Invalid character id" },
      { status: 400 },
    );
  }

  const character = await loadCharacter(id);

  if (!character) {
    return NextResponse.json(
      { error: "Character not found" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(Number(character.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  await db.query(`DELETE FROM studio_characters WHERE id = $1;`, [id]);

  return NextResponse.json({ ok: true });
}
