import { NextRequest, NextResponse } from "next/server";

import { getContentItemById } from "@/lib/content-items-store";
import { approveContentCard } from "@/lib/marketing-workflow";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
    itemId: string;
  }>;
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
    const { workflowCompleted } =
      await approveContentCard(itemId);

    return NextResponse.json({
      ok: true,
      workflowCompleted,
    });
  } catch (error) {
    console.error(
      "Content card approval failed:",
      error,
    );

    return NextResponse.json(
      {
        error: "Approval failed",
        message:
          error instanceof Error
            ? error.message
            : "Unknown error",
      },
      { status: 500 },
    );
  }
}
