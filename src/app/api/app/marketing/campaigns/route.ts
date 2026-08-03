import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

type WorkflowRow = {
  id: string;
  request_text: string;
  status: string;
  manager_analysis: unknown | null;
  final_result: unknown | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
};

function parsePositiveInteger(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(
      tenantIdParam === null ? null : parsePositiveInteger(tenantIdParam),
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

  // marketing_workflows has no dedicated goal/audience/date-range fields --
  // there is no separate "campaign" table. Each workflow run is treated as
  // one ad-hoc campaign card, per Owner's explicit call in the mockup
  // comments (StrategyTab.tsx source note): show request_text/
  // manager_analysis/final_result as-is, don't invent a new schema.
  const result = await db.query<WorkflowRow>(
    `
      SELECT id, request_text, status, manager_analysis, final_result,
             started_at, completed_at, created_at
      FROM marketing_workflows
      WHERE tenant_id = $1
      ORDER BY created_at DESC
      LIMIT 100;
    `,
    [tenantId],
  );

  return NextResponse.json({
    campaigns: result.rows.map((row) => ({
      id: Number(row.id),
      requestText: row.request_text,
      status: row.status,
      managerAnalysis: row.manager_analysis,
      finalResult: row.final_result,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      createdAt: row.created_at,
    })),
  });
}
