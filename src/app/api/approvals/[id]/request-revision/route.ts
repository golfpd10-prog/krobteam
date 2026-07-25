import { NextRequest, NextResponse } from "next/server";

import {
  ApprovalError,
  approveApprovalRequest,
  getApprovalById,
} from "@/lib/approvals";
import { getContentItemsForWorkflow } from "@/lib/content-items-store";
import {
  requestQaGateRevisionForApproval,
  resumeMarketingWorkflow,
  type MarketingWorkflowResult,
} from "@/lib/marketing-workflow";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { QA_ESCALATION_APPROVAL_TYPE } from "@/lib/qa-pipeline";
import { appendFileDeliveryMessage } from "@/lib/secretary-mali-chat-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MARKETING_WORKFLOW_TYPE = "marketing_workflow";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

type RequestRevisionBody = {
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
 * Unlike approve/route.ts and reject/route.ts, this does NOT go through
 * runMarketingWorkflow()'s top-level dispatcher -- that dispatcher's
 * "already running" guard exists to reject a genuinely concurrent duplicate
 * call, but requestQaGateRevisionForApproval() (already run by the caller
 * before this) rerun the affected creative step(s) via
 * rerunCreativeStepForRevision, which stamps this same workflow row
 * 'running' as an unrelated pre-existing side effect (startMarketingWorkflowStep
 * touches the parent workflow, not just its own step) before this function
 * is ever reached. Going through the dispatcher here would make that guard
 * misfire on every single revision request. resumeMarketingWorkflow()
 * itself re-checks the approval status (which this route already moved to
 * 'approved' above) before doing anything, so calling it directly is just
 * as safe and skips the false-positive check entirely.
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

  try {
    const workflow = await resumeMarketingWorkflow(workflowId);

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
      "Marketing Workflow resume-after-revision-request failed:",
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

    let body: RequestRevisionBody;

    try {
      body =
        (await request.json()) as RequestRevisionBody;
    } catch {
      return NextResponse.json(
        {
          error: "Invalid request body",
          message: "Request body must be valid JSON",
        },
        { status: 400 },
      );
    }

    const requestedTenantId = parsePositiveInteger(
      body.tenantId,
    );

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

    const decisionNote =
      typeof body.decisionNote === "string"
        ? body.decisionNote.trim()
        : "";

    if (!decisionNote) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "decisionNote is required when requesting a revision",
        },
        { status: 400 },
      );
    }

    const existingApproval = await getApprovalById(
      approvalId,
      { tenantId },
    );

    if (!existingApproval) {
      return NextResponse.json(
        {
          error: "Approval error",
          message: "Approval not found",
        },
        { status: 404 },
      );
    }

    // "ส่งกลับให้แก้" only makes sense for a QA-gate escalation ("ต้องตรวจเอง")
    // -- the plain end-of-workflow content approval has no QA gate to
    // re-review, so it stays Approve/Reject only.
    if (
      existingApproval.approvalType !==
      QA_ESCALATION_APPROVAL_TYPE
    ) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "This approval does not support requesting a revision",
        },
        { status: 400 },
      );
    }

    const decisionBy =
      typeof body.decisionBy === "string" &&
      body.decisionBy.trim()
        ? body.decisionBy.trim()
        : (sessionUserEmail ?? "Owner");

    const approval = await approveApprovalRequest({
      approvalId,
      tenantId,
      decisionBy,
      decisionNote,
      decisionPayload: { action: "revision_requested" },
    });

    try {
      await requestQaGateRevisionForApproval({
        workflowId: approval.workflowId,
        guidance: decisionNote,
      });
    } catch (error) {
      console.error(
        "QA gate revision request failed:",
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
      "Approval request-revision API error:",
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
