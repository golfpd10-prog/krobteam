import { NextRequest, NextResponse } from "next/server";

import { requireOwnerUser } from "@/lib/owner-auth";
import { db } from "@/lib/db";
import { getMarketingWorkflowForTask } from "@/lib/marketing-content-preview";
import { resumeMarketingWorkflow } from "@/lib/marketing-workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

// Owner-triggered "ลองอีกครั้ง" button on /app/activity (OwnerActivityTable)
// for a task whose workflowFailed -- see marketing-workflow-retry.ts's
// cron-driven sweep for the automatic side of this. Deliberately not
// capped by AUTO_RETRY_MAX_ATTEMPTS: that cap exists to stop an unattended
// loop from burning credits forever, not to stop the Owner from explicitly
// asking for one more try after reading the error.
export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  const { id } = await context.params;
  const taskId = parsePositiveInteger(id);

  if (taskId === null) {
    return NextResponse.json({ error: "Invalid task id" }, { status: 400 });
  }

  const user = await requireOwnerUser();

  const taskResult = await db.query<{ tenant_id: string }>(
    `SELECT tenant_id FROM tasks WHERE id = $1;`,
    [taskId],
  );

  const task = taskResult.rows[0];

  // Same "not found either way" discipline as the Task Detail page --
  // never confirm a task id exists if it belongs to another tenant.
  if (!task || Number(task.tenant_id) !== user.tenantId) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  const workflow = await getMarketingWorkflowForTask(taskId);

  if (!workflow) {
    return NextResponse.json(
      { error: "This task has no Marketing Workflow" },
      { status: 404 },
    );
  }

  if (workflow.status !== "failed") {
    return NextResponse.json(
      {
        error: "This task's Marketing Workflow is not in a failed state",
      },
      { status: 409 },
    );
  }

  try {
    const result = await resumeMarketingWorkflow(workflow.id);

    return NextResponse.json({ result });
  } catch (error) {
    console.error(
      `Manual retry of Marketing Workflow ${workflow.id} failed:`,
      error,
    );

    const message =
      error instanceof Error ? error.message : "Retry failed";

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
