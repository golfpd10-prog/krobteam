import { NextRequest, NextResponse } from "next/server";

import { ApprovalError, getApprovalById } from "@/lib/approvals";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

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

export async function GET(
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

    const approval = await getApprovalById(approvalId);

    if (!approval) {
      return NextResponse.json(
        {
          error: "Approval not found",
        },
        { status: 404 },
      );
    }

    try {
      await assertTenantAccessible(approval.tenantId);
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        return NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        );
      }
      throw scopeError;
    }

    return NextResponse.json({
      approval,
    });
  } catch (error) {
    if (error instanceof ApprovalError) {
      const status =
        error.code === "FORBIDDEN" ? 403 : 404;

      return NextResponse.json(
        {
          error: "Approval access error",
          message: error.message,
        },
        { status },
      );
    }

    console.error(
      "Approval detail GET API error:",
      error,
    );

    return NextResponse.json(
      {
        error: "Database Error",
      },
      { status: 500 },
    );
  }
}
