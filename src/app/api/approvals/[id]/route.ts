import { NextRequest, NextResponse } from "next/server";

import { ApprovalError, getApprovalById } from "@/lib/approvals";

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

    const tenantIdParam =
      request.nextUrl.searchParams.get("tenantId");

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

    const tenantId =
      tenantIdParam === null
        ? undefined
        : parsePositiveInteger(tenantIdParam)!;

    const approval = await getApprovalById(
      approvalId,
      { tenantId },
    );

    if (!approval) {
      return NextResponse.json(
        {
          error: "Approval not found",
        },
        { status: 404 },
      );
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
