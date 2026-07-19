import { NextRequest, NextResponse } from "next/server";

import { ApprovalError, approveApprovalRequest } from "@/lib/approvals";
import { getContentItemsForWorkflow } from "@/lib/content-items-store";
import { getMarketingWorkflowById } from "@/lib/marketing-workflow-store";
import {
  runMarketingWorkflow,
  type MarketingWorkflowResult,
} from "@/lib/marketing-workflow";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { appendFileDeliveryMessage } from "@/lib/secretary-mali-chat-log";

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

    // Once the resumed run actually finishes (not gated on another
    // approval), tell the Owner in the Secretary Mali chat that a
    // downloadable file is ready -- persisted server-side so it survives a
    // reload, unlike the chat's own optimistic append of this same message.
    if (
      workflow.status === "completed" ||
      workflow.status === "completed_with_errors"
    ) {
      try {
        const contentItems = await getContentItemsForWorkflow(
          workflow.workflowId,
        );

        await appendFileDeliveryMessage({
          taskId: workflow.taskId,
          contentItemCount: contentItems.length,
        });
      } catch (deliveryError) {
        // A failure to post the chat message must not fail the Approve
        // request itself -- the Task and its content already exist and are
        // reachable from /tasks/{id} regardless.
        console.error(
          "Failed to persist file-delivery chat message:",
          deliveryError,
        );
      }
    }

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

    const requestedTenantId = parsePositiveInteger(
      body.tenantId,
    );

    // An Owner session can never be trusted to supply its own tenantId --
    // that would let a tampered request approve another tenant's content.
    // Admins keep today's behavior (client-supplied tenantId, unrestricted).
    let tenantId: number;
    let sessionUserEmail: string | null;

    try {
      const resolved = await resolveAuthorizedTenantId(
        requestedTenantId,
      );
      tenantId = resolved.tenantId;
      sessionUserEmail = resolved.user.email;
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        return NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        );
      }
      throw scopeError;
    }

    const decisionBy =
      typeof body.decisionBy === "string" &&
      body.decisionBy.trim()
        ? body.decisionBy.trim()
        : (sessionUserEmail ?? "Owner");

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
