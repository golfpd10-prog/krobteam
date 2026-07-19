import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  getMarketingWorkflowContent,
  getMarketingWorkflowForTask,
  redactMarketingWorkflowContentForOwner,
} from "@/lib/marketing-content-preview";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

/**
 * Feeds the chat's post-approve download card the same data
 * getMarketingWorkflowContent already produces for /tasks/{id} -- the file
 * an Owner downloads from either surface must never drift apart.
 */
export async function GET(
  _request: NextRequest,
  { params }: PageProps,
) {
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

  const taskResult = await db.query<{
    title: string;
    tenant_id: string;
  }>(
    `SELECT title, tenant_id FROM tasks WHERE id = $1 LIMIT 1;`,
    [taskId],
  );

  const taskRow = taskResult.rows[0];

  if (!taskRow) {
    return NextResponse.json(
      { error: "Task not found" },
      { status: 404 },
    );
  }

  let sessionUser;

  try {
    sessionUser = await assertTenantAccessible(
      Number(taskRow.tenant_id),
    );
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: "Task not found" },
        { status: 404 },
      );
    }
    throw scopeError;
  }

  const marketingWorkflow = await getMarketingWorkflowForTask(taskId);

  if (!marketingWorkflow) {
    return NextResponse.json(
      {
        error: "No Marketing Workflow for this task",
      },
      { status: 404 },
    );
  }

  const content = await getMarketingWorkflowContent(
    marketingWorkflow.id,
  );

  if (
    !content ||
    (!content.contentWriter &&
      !content.imageCreator &&
      !content.videoCreator)
  ) {
    return NextResponse.json(
      { error: "No downloadable content yet" },
      { status: 404 },
    );
  }

  const isOwnerSession = sessionUser.role === "owner";

  const safeContent = isOwnerSession
    ? redactMarketingWorkflowContentForOwner(content)
    : content;

  return NextResponse.json({
    taskTitle: taskRow.title,
    taskId,
    // Internal Marketing Workflow ID -- Admin-only (ChatDownloadCard
    // ignores this for Owner sessions and uses taskId instead).
    workflowId: isOwnerSession ? null : marketingWorkflow.id,
    contentWriter: safeContent.contentWriter,
    imageCreator: safeContent.imageCreator,
    videoCreator: safeContent.videoCreator,
    publishTarget: safeContent.publishTarget,
  });
}
