import { NextRequest, NextResponse } from "next/server";

import {
  APPROVAL_STATUS_VALUES,
  listApprovals,
  type ApprovalStatus,
} from "@/lib/approvals";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

function parsePositiveInteger(
  value: string | null,
): number | null {
  if (value === null) {
    return null;
  }

  const normalized = value.trim();

  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);

  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
}

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;

    const tenantIdParam =
      searchParams.get("tenantId");

    if (
      tenantIdParam !== null &&
      parsePositiveInteger(tenantIdParam) === null
    ) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "tenantId must be a positive integer",
        },
        { status: 400 },
      );
    }

    const taskIdParam = searchParams.get("taskId");

    if (
      taskIdParam !== null &&
      parsePositiveInteger(taskIdParam) === null
    ) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "taskId must be a positive integer",
        },
        { status: 400 },
      );
    }

    const statusParam = searchParams.get("status");

    if (
      statusParam !== null &&
      !(
        APPROVAL_STATUS_VALUES as readonly string[]
      ).includes(statusParam)
    ) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: `status must be one of: ${APPROVAL_STATUS_VALUES.join(", ")}`,
        },
        { status: 400 },
      );
    }

    const departmentKeyParam =
      searchParams.get("departmentKey");

    let tenantId: number;

    try {
      const resolved = await resolveAuthorizedTenantId(
        tenantIdParam === null
          ? null
          : parsePositiveInteger(tenantIdParam)!,
      );
      tenantId = resolved.tenantId;
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        return NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        );
      }
      throw scopeError;
    }

    const approvals = await listApprovals({
      tenantId,
      taskId:
        taskIdParam === null
          ? undefined
          : parsePositiveInteger(taskIdParam)!,
      status:
        statusParam === null
          ? undefined
          : (statusParam as ApprovalStatus),
      departmentKey:
        departmentKeyParam === null
          ? undefined
          : departmentKeyParam,
    });

    return NextResponse.json({
      approvals,
    });
  } catch (error) {
    console.error("Approvals GET API error:", error);

    return NextResponse.json(
      {
        error: "Database Error",
      },
      { status: 500 },
    );
  }
}
