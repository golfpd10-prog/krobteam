import { NextRequest, NextResponse } from "next/server";

import { ApprovalError, rejectApprovalRequest } from "@/lib/approvals";
import { rejectMarketingWorkflowForApproval } from "@/lib/marketing-workflow";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MARKETING_WORKFLOW_TYPE = "marketing_workflow";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

type RejectRequestBody = {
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
 * Stops the specific Department Workflow that this approval was gating.
 * Only Marketing has an implemented Workflow today; see the matching note
 * in approve/route.ts.
 */
async function stopGatedWorkflow(
  workflowType: string,
  workflowId: number,
  reason: string,
): Promise<{ stopped: boolean; stopError: string | null }> {
  if (workflowType !== MARKETING_WORKFLOW_TYPE) {
    return { stopped: false, stopError: null };
  }

  try {
    await rejectMarketingWorkflowForApproval({
      workflowId,
      reason,
    });

    return { stopped: true, stopError: null };
  } catch (error) {
    console.error(
      "Marketing Workflow rejection handling failed:",
      error,
    );

    return {
      stopped: false,
      stopError:
        error instanceof Error
          ? error.message
          : "Unknown Marketing Workflow rejection error",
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

    let body: RejectRequestBody;

    try {
      body =
        (await request.json()) as RejectRequestBody;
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
            "decisionNote is required when rejecting an approval",
        },
        { status: 400 },
      );
    }

    const decisionBy =
      typeof body.decisionBy === "string" &&
      body.decisionBy.trim()
        ? body.decisionBy.trim()
        : (sessionUserEmail ?? "Owner");

    const approval = await rejectApprovalRequest({
      approvalId,
      tenantId,
      decisionBy,
      decisionNote,
    });

    const { stopped, stopError } =
      await stopGatedWorkflow(
        approval.workflowType,
        approval.workflowId,
        decisionNote,
      );

    return NextResponse.json({
      approval,
      workflowRejected: stopped,
      stopError,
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
      "Approval reject API error:",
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
