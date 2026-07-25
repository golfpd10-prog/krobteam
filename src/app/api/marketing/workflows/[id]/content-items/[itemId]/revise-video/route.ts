import { NextRequest, NextResponse } from "next/server";

import { getContentItemById } from "@/lib/content-items-store";
import { reviseContentCardVideo } from "@/lib/marketing-workflow";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_NOTE_LENGTH = 2000;

type PageProps = {
  params: Promise<{
    id: string;
    itemId: string;
  }>;
};

type ReviseRequestBody = {
  note?: unknown;
};

function parsePositiveInteger(value: string): number | null {
  const normalized = value.trim();

  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);

  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
}

export async function POST(
  request: NextRequest,
  { params }: PageProps,
) {
  const { id, itemId: itemIdParam } = await params;
  const workflowId = parsePositiveInteger(id);
  const itemId = parsePositiveInteger(itemIdParam);

  if (workflowId === null || itemId === null) {
    return NextResponse.json(
      {
        error: "Validation error",
        message:
          "workflowId and itemId must be positive integers",
      },
      { status: 400 },
    );
  }

  let body: ReviseRequestBody;

  try {
    body = (await request.json()) as ReviseRequestBody;
  } catch {
    return NextResponse.json(
      {
        error: "Invalid request body",
        message: "Request body must be valid JSON",
      },
      { status: 400 },
    );
  }

  const note =
    typeof body.note === "string" ? body.note.trim() : "";

  if (!note) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "note is required",
      },
      { status: 400 },
    );
  }

  if (note.length > MAX_NOTE_LENGTH) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `note must not exceed ${MAX_NOTE_LENGTH} characters`,
      },
      { status: 400 },
    );
  }

  const targetItem = await getContentItemById(itemId);

  if (!targetItem) {
    return NextResponse.json(
      { error: "Content item not found" },
      { status: 404 },
    );
  }

  if (targetItem.workflowId !== workflowId) {
    return NextResponse.json(
      {
        error: "Validation error",
        message:
          "Content item does not belong to this Workflow",
      },
      { status: 400 },
    );
  }

  try {
    await assertTenantAccessible(targetItem.tenantId);
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  try {
    await reviseContentCardVideo({
      workflowId,
      contentSequence: targetItem.sequence,
      instructions: note,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    // No automatic retry -- a failed AI-revision call surfaces to the
    // Owner as an error, same as any other content generation failure,
    // rather than silently looping.
    console.error(
      "Video card revision failed:",
      error,
    );

    return NextResponse.json(
      {
        error: "Video Creator revision failed",
        message:
          error instanceof Error
            ? error.message
            : "Unknown Video Creator error",
      },
      { status: 500 },
    );
  }
}
