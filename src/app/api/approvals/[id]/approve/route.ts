import { NextRequest, NextResponse } from "next/server";

import { ApprovalError, approveApprovalRequest } from "@/lib/approvals";
import { getMarketingWorkflowById } from "@/lib/marketing-workflow-store";
import {
  runMarketingWorkflow,
  type MarketingWorkflowResult,
} from "@/lib/marketing-workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MARKETING_WORKFLOW_TYPE = "marketing_workflow";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

type ApproveRequestBody = {
  tenantId?: unknown;
  decisionBy?: unknown;
  decisionNote?: unknown;
};

function parsePositiveInteger(
  value: unknown,
): number | null {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
  ) {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim();

    if (!/^\d+$/.test(normalized)) {
      return null;
    }

    const parsed = Number(normalized);

    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  return null;
}

/**
 * Resumes the specific Department Workflow that this approval was gating.
 * Only Marketing has an implemented Workflow today -- other departmentKeys
 * simply have nothing to resume, which is correct until their own
 * Workflow engine exists (Reuse First: don't invent a dispatch table for
 * Departments that don't exist in code yet).
 */
async function resumeGatedWorkflow(
  workflowType: string,
  workflowId: number,
): Promise<{
  resumed: boolean;
  workflow: MarketingWorkflowResult | null;
  resumeError: string | null;
}> {
  if (workflowType !== MARKETING_WORKFLOW_TYPE) {
    return {
      resumed: false,
      workflow: null,
      resumeError: null,
    };
  }

  const marketingWorkflow =
    await getMarketingWorkflowById(workflowId);

  if (!marketingWorkflow) {
    return {
      resumed: false,
      workflow: null,
      resumeError: "Marketing Workflow not found",
    };
  }

  try {
    const workflow = await runMarketingWorkflow({
      taskId: marketingWorkflow.workflow.taskId,
      knowledgeBaseId:
        marketingWorkflow.workflow.knowledgeBaseId,
    });

    return {
      resumed: true,
      workflow,
      resumeError: null,
    };
  } catch (error) {
    console.error(
      "Marketing Workflow resume-after-approval failed:",
      error,
    );

    return {
      resumed: false,
      workflow: null,
      resumeError:
        error instanceof Error
          ? error.message
          : "Unknown Marketing Workflow resume error",
    };
  }
}

export async function POST(
  request: NextRequest,
  { params }: PageProps,
) {
  try {
    const { id } = await params;
    const approvalId = parsePositiveInteger(id);

    if (approvalId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "Approval id must be a positive integer",
        },
        { status: 400 },
      );
    }

    let body: ApproveRequestBody;

    try {
      body =
        (await request.json()) as ApproveRequestBody;
    } catch {
      body = {};
    }

    const tenantId = parsePositiveInteger(
      body.tenantId,
    );

    if (tenantId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "tenantId must be a positive integer",
        },
        { status: 400 },
      );
    }

    const decisionBy =
      typeof body.decisionBy === "string" &&
      body.decisionBy.trim()
        ? body.decisionBy.trim()
        : "Owner";

    const decisionNote =
      typeof body.decisionNote === "string" &&
      body.decisionNote.trim()
        ? body.decisionNote.trim()
        : null;

    const approval = await approveApprovalRequest({
      approvalId,
      tenantId,
      decisionBy,
      decisionNote,
    });

    const { resumed, workflow, resumeError } =
      await resumeGatedWorkflow(
        approval.workflowType,
        approval.workflowId,
      );

    return NextResponse.json({
      approval,
      workflowResumed: resumed,
      workflow,
      resumeError,
    });
  } catch (error) {
    if (error instanceof ApprovalError) {
      const status =
        error.code === "NOT_FOUND"
          ? 404
          : error.code === "FORBIDDEN"
            ? 403
            : 409;

      return NextResponse.json(
        {
          error: "Approval error",
          message: error.message,
        },
        { status },
      );
    }

    console.error(
      "Approval approve API error:",
      error,
    );

    return NextResponse.json(
      {
        error: "Database Error",
        message:
          error instanceof Error
            ? error.message
            : "Unknown error",
      },
      { status: 500 },
    );
  }
}
