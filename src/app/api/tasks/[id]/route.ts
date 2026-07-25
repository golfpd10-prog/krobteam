import { NextRequest, NextResponse } from "next/server";

import { listApprovals, redactApprovalForOwner } from "@/lib/approvals";
import {
  getContentItemsForWorkflow,
  redactContentItemsForOwner,
  type StoredContentItem,
} from "@/lib/content-items-store";
import { db } from "@/lib/db";
import { getOwnerContentCards } from "@/lib/marketing-content-preview";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";
import { QA_ESCALATION_APPROVAL_TYPE } from "@/lib/qa-pipeline";

type TaskStatus =
  | "open"
  | "in_progress"
  | "waiting_approval"
  | "done"
  | "cancelled";

type TaskRow = {
  id: string;
  tenant_id: string;
  title: string;
  status: TaskStatus;
  updated_at: string;
};

type MarketingWorkflowRow = {
  id: string;
  status: string;
  error: string | null;
};

type PageProps = {
  params: Promise<{
    id: string;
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

export async function GET(
  _request: NextRequest,
  { params }: PageProps,
) {
  try {
    const { id } = await params;
    const taskId = parsePositiveInteger(id);

    if (taskId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "Task id must be a positive integer",
        },
        { status: 400 },
      );
    }

    const result = await db.query<TaskRow>(
      `
        SELECT id, tenant_id, title, status, updated_at
        FROM tasks
        WHERE id = $1
        LIMIT 1;
      `,
      [taskId],
    );

    const row = result.rows[0];

    if (!row) {
      return NextResponse.json(
        { error: "Task not found" },
        { status: 404 },
      );
    }

    let sessionUser;

    try {
      sessionUser = await assertTenantAccessible(
        Number(row.tenant_id),
      );
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        // An Owner probing another tenant's task id sees "not found", not
        // "forbidden" -- don't confirm the id exists at all.
        return NextResponse.json(
          { error: "Task not found" },
          { status: 404 },
        );
      }
      throw scopeError;
    }

    const pendingApprovals = await listApprovals({
      taskId,
      status: "pending",
      limit: 1,
    });

    const marketingWorkflowResult =
      await db.query<MarketingWorkflowRow>(
        `
          SELECT id, status, error
          FROM marketing_workflows
          WHERE task_id = $1
          ORDER BY created_at DESC
          LIMIT 1;
        `,
        [taskId],
      );

    const marketingWorkflowRow =
      marketingWorkflowResult.rows[0] ?? null;

    // The chat's ApprovalCard needs the live, per-item-revisable rows (not
    // the one-time step snapshot) to show the same "ขอแก้ไข" UI /tasks/{id}
    // has -- piggybacking on this already-polled endpoint avoids a second
    // poll loop just for content items.
    const rawContentItems: StoredContentItem[] = marketingWorkflowRow
      ? await getContentItemsForWorkflow(Number(marketingWorkflowRow.id))
      : [];

    // Same redaction rationale as pendingApproval below -- a live polled
    // response, not just a render choice.
    const contentItems =
      sessionUser.role === "owner"
        ? redactContentItemsForOwner(rawContentItems)
        : rawContentItems;

    // The chat's ApprovalCard used to derive its image/video preview from
    // pendingApproval.requestPayload.completedSteps -- a one-time snapshot
    // taken when the approval was *created*, and nulled outright for Owner
    // sessions by redactApprovalForOwner below, so an Owner's chat approval
    // card never had an image to show at all (see bug report: content
    // showed up in the chat card, but never with a picture). Already
    // Owner-safe (same shape /app/tasks/{id} renders via ContentCardReview)
    // and safe for Admin too -- the technical fields it omits (camera
    // direction, imagePrompt, etc.) are still visible there via the raw
    // payload JSON toggle, so nothing is lost by using this lighter shape
    // for the actual image display.
    const contentCards = marketingWorkflowRow
      ? await getOwnerContentCards(Number(marketingWorkflowRow.id))
      : [];

    // Redact for Owner sessions -- this response reaches the browser as a
    // live, inspectable network call regardless of what the calling UI
    // chooses to render, so hiding it client-side isn't enough.
    const pendingApproval = pendingApprovals[0]
      ? sessionUser.role === "owner"
        ? redactApprovalForOwner(pendingApprovals[0])
        : pendingApprovals[0]
      : null;

    // Derived from the *unredacted* row -- a plain boolean carries no
    // technical detail itself, unlike the approvalType string it's derived
    // from (which redactApprovalForOwner already stripped above for Owner
    // sessions), so it's safe to send regardless of role.
    const pendingApprovalAllowsRevisionRequest =
      pendingApprovals[0]?.approvalType ===
      QA_ESCALATION_APPROVAL_TYPE;

    return NextResponse.json({
      task: {
        id: Number(row.id),
        tenantId: Number(row.tenant_id),
        title: row.title,
        status: row.status,
        updatedAt: row.updated_at,
      },
      pendingApproval,
      pendingApprovalAllowsRevisionRequest,
      marketingWorkflow: marketingWorkflowRow
        ? {
            id: Number(marketingWorkflowRow.id),
            status: marketingWorkflowRow.status,
            error: marketingWorkflowRow.error,
            contentItems,
            contentCards,
          }
        : null,
    });
  } catch (error) {
    console.error("Task detail GET API error:", error);

    return NextResponse.json(
      { error: "Database Error" },
      { status: 500 },
    );
  }
}
