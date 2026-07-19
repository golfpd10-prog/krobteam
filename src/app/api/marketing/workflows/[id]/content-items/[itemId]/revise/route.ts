import { NextRequest, NextResponse } from "next/server";

import {
  applyContentItemRevision,
  getContentItemsForWorkflow,
  setContentItemStatus,
} from "@/lib/content-items-store";
import { reviseContentItem } from "@/lib/content-writer";
import { getMarketingWorkflowById } from "@/lib/marketing-workflow-store";
import type { MarketingManagerPlan } from "@/lib/marketing-manager";
import { getStrategyBrief } from "@/lib/marketing-content-preview";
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

  const workflowWithSteps =
    await getMarketingWorkflowById(workflowId);

  if (!workflowWithSteps) {
    return NextResponse.json(
      { error: "Marketing Workflow not found" },
      { status: 404 },
    );
  }

  const { workflow, steps } = workflowWithSteps;

  try {
    await assertTenantAccessible(workflow.tenantId);
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  const managerPlan =
    workflow.managerAnalysis as MarketingManagerPlan | null;

  if (!managerPlan) {
    return NextResponse.json(
      {
        error: "Marketing Workflow error",
        message:
          "Workflow is missing its Manager Analysis snapshot",
      },
      { status: 409 },
    );
  }

  const strategyBrief = getStrategyBrief(steps);

  if (!strategyBrief) {
    return NextResponse.json(
      {
        error: "Marketing Workflow error",
        message:
          "Workflow has no Content Strategist output to revise against",
      },
      { status: 409 },
    );
  }

  const allItems = await getContentItemsForWorkflow(workflowId);
  const targetItem = allItems.find((item) => item.id === itemId);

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

  const siblingItems = allItems
    .filter((item) => item.id !== itemId)
    .map((item) => item.contentJson);

  await setContentItemStatus(
    itemId,
    "revision_requested",
    note,
  );

  try {
    const revision = await reviseContentItem({
      tenantId: workflow.tenantId,
      requestText: workflow.requestText,
      managerAnalysis: managerPlan.managerAnalysis,
      strategyBrief,
      targetItem: targetItem.contentJson,
      siblingItems,
      revisionNote: note,
    });

    const updated = await applyContentItemRevision(
      itemId,
      revision.item,
    );

    return NextResponse.json({
      item: updated,
      generation: revision.generation,
    });
  } catch (error) {
    await setContentItemStatus(
      itemId,
      "revision_failed",
      note,
    );

    console.error(
      "Content item revision failed:",
      error,
    );

    return NextResponse.json(
      {
        error: "Content Writer revision failed",
        message:
          error instanceof Error
            ? error.message
            : "Unknown Content Writer error",
      },
      { status: 500 },
    );
  }
}
