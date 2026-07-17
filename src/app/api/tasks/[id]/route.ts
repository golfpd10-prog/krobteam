import { NextRequest, NextResponse } from "next/server";

import { listApprovals } from "@/lib/approvals";
import { db } from "@/lib/db";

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

    return NextResponse.json({
      task: {
        id: Number(row.id),
        tenantId: Number(row.tenant_id),
        title: row.title,
        status: row.status,
        updatedAt: row.updated_at,
      },
      pendingApproval: pendingApprovals[0] ?? null,
      marketingWorkflow: marketingWorkflowRow
        ? {
            id: Number(marketingWorkflowRow.id),
            status: marketingWorkflowRow.status,
            error: marketingWorkflowRow.error,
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
