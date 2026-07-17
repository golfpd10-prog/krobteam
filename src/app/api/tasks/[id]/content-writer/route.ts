import { NextRequest, NextResponse } from "next/server";

import { runContentWriter } from "@/lib/content-writer";
import { db } from "@/lib/db";
import type { ContentStrategistStrategyBrief } from "@/lib/content-strategist";
import type {
  MarketingExecutionStep,
  MarketingManagerPlan,
} from "@/lib/marketing-manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type TaskRow = {
  tenant_id: string;
  title: string;
  description: string | null;
  manager_analysis: MarketingManagerPlan | null;
};

type RequestBody = {
  knowledgeBaseId?: unknown;
  strategyBrief?: unknown;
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

    return Number.isSafeInteger(parsed) && parsed > 0
      ? parsed
      : null;
  }

  return null;
}

function getOriginalRequest(
  description: string | null,
  fallback: string,
): string {
  if (!description) {
    return fallback;
  }

  const marker = "Original Owner request:";
  const index = description.indexOf(marker);

  if (index < 0) {
    return fallback;
  }

  const afterMarker = description
    .slice(index + marker.length)
    .trim();

  const routedIndex = afterMarker.indexOf(
    "\n\nRouted department:",
  );

  const requestText =
    routedIndex >= 0
      ? afterMarker.slice(0, routedIndex).trim()
      : afterMarker;

  return requestText || fallback;
}

export async function POST(
  request: NextRequest,
  context: {
    params: Promise<{
      id: string;
    }>;
  },
) {
  try {
    const { id } = await context.params;
    const taskId = parsePositiveInteger(id);

    if (taskId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "Task id must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    let body: RequestBody;

    try {
      body = (await request.json()) as RequestBody;
    } catch {
      return NextResponse.json(
        {
          error: "Invalid request body",
          message: "Request body must be valid JSON",
        },
        {
          status: 400,
        },
      );
    }

    const knowledgeBaseId = parsePositiveInteger(
      body.knowledgeBaseId,
    );

    if (knowledgeBaseId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "knowledgeBaseId must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    if (
      typeof body.strategyBrief !== "object" ||
      body.strategyBrief === null
    ) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "strategyBrief is required",
        },
        {
          status: 400,
        },
      );
    }

    const taskResult = await db.query<TaskRow>(
      `
        SELECT
          tenant_id,
          title,
          description,
          manager_analysis
        FROM tasks
        WHERE id = $1
        LIMIT 1;
      `,
      [taskId],
    );

    const task = taskResult.rows[0];

    if (!task) {
      return NextResponse.json(
        {
          error: "Task not found",
        },
        {
          status: 404,
        },
      );
    }

    if (!task.manager_analysis) {
      return NextResponse.json(
        {
          error: "Task is not ready",
          message:
            "Marketing Manager analysis not found",
        },
        {
          status: 409,
        },
      );
    }

    const executionStep =
      task.manager_analysis.executionPlan.find(
        (step: MarketingExecutionStep) =>
          step.assignedEmployeeKey ===
          "content_writer",
      );

    if (!executionStep) {
      return NextResponse.json(
        {
          error: "Content Writer step not found",
        },
        {
          status: 404,
        },
      );
    }

    const result = await runContentWriter({
      tenantId: Number(task.tenant_id),
      knowledgeBaseId,
      requestText: getOriginalRequest(
        task.description,
        task.title,
      ),
      managerAnalysis:
        task.manager_analysis.managerAnalysis,
      executionStep,
      strategyBrief:
        body.strategyBrief as ContentStrategistStrategyBrief,
    });

    return NextResponse.json({
      taskId,
      result,
    });
  } catch (error) {
    console.error(
      "Content Writer API error:",
      error,
    );

    return NextResponse.json(
      {
        error: "Content Writer execution failed",
        message:
          error instanceof Error
            ? error.message
            : "Unknown Content Writer error",
      },
      {
        status: 500,
      },
    );
  }
}
