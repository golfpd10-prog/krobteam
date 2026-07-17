import { NextRequest, NextResponse } from "next/server";

import { runContentStrategist } from "@/lib/content-strategist";
import { db } from "@/lib/db";
import type {
  MarketingExecutionStep,
  MarketingManagerAnalysis,
  MarketingManagerPlan,
} from "@/lib/marketing-manager";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

type RequestBody = {
  knowledgeBaseId?: unknown;
  step?: unknown;
};

type TaskRow = {
  id: string;
  tenant_id: string;
  title: string;
  description: string | null;
  manager_analysis: MarketingManagerPlan | null;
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

    if (
      Number.isSafeInteger(parsed) &&
      parsed > 0
    ) {
      return parsed;
    }
  }

  return null;
}

function extractOriginalRequest(
  description: string | null,
  fallbackTitle: string,
): string {
  if (!description) {
    return fallbackTitle;
  }

  const marker = "Original Owner request:";
  const markerIndex = description.indexOf(marker);

  if (markerIndex === -1) {
    return fallbackTitle;
  }

  const afterMarker = description
    .slice(markerIndex + marker.length)
    .trim();

  const routedDepartmentIndex =
    afterMarker.indexOf("\n\nRouted department:");

  const requestText =
    routedDepartmentIndex >= 0
      ? afterMarker
          .slice(0, routedDepartmentIndex)
          .trim()
      : afterMarker.trim();

  return requestText || fallbackTitle;
}

function findContentStrategistStep(
  executionPlan: MarketingExecutionStep[],
  requestedStep: number | null,
): MarketingExecutionStep | null {
  if (requestedStep !== null) {
    const exactStep = executionPlan.find(
      (step) => step.step === requestedStep,
    );

    if (
      exactStep?.assignedEmployeeKey ===
      "content_strategist"
    ) {
      return exactStep;
    }

    return null;
  }

  return (
    executionPlan.find(
      (step) =>
        step.assignedEmployeeKey ===
        "content_strategist",
    ) ?? null
  );
}

export async function POST(
  request: NextRequest,
  { params }: PageProps,
) {
  const startedAt = Date.now();

  try {
    const { id } = await params;
    const taskId = parsePositiveInteger(id);

    if (taskId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "Task id must be a positive integer",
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
          message:
            "Request body must be valid JSON",
        },
        {
          status: 400,
        },
      );
    }

    const knowledgeBaseId =
      parsePositiveInteger(body.knowledgeBaseId);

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

    const requestedStep =
      body.step === undefined ||
      body.step === null ||
      body.step === ""
        ? null
        : parsePositiveInteger(body.step);

    if (
      body.step !== undefined &&
      body.step !== null &&
      body.step !== "" &&
      requestedStep === null
    ) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "step must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    const taskResult = await db.query<TaskRow>(
      `
        SELECT
          id,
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
            "Task does not have Marketing Manager Analysis",
        },
        {
          status: 409,
        },
      );
    }

    const executionStep =
      findContentStrategistStep(
        task.manager_analysis.executionPlan,
        requestedStep,
      );

    if (!executionStep) {
      return NextResponse.json(
        {
          error:
            "Content Strategist step not found",
          message:
            requestedStep === null
              ? "Task has no execution step assigned to Content Strategist"
              : `Step ${requestedStep} is not assigned to Content Strategist`,
        },
        {
          status: 404,
        },
      );
    }

    const requestText = extractOriginalRequest(
      task.description,
      task.title,
    );

    const result = await runContentStrategist({
      tenantId: Number(task.tenant_id),
      knowledgeBaseId,
      requestText,
      managerAnalysis:
        task.manager_analysis
          .managerAnalysis as MarketingManagerAnalysis,
      executionStep,
    });

    return NextResponse.json({
      taskId,
      result,
      processingTimeMs:
        Date.now() - startedAt,
    });
  } catch (error) {
    console.error(
      "Content Strategist API error:",
      error,
    );

    return NextResponse.json(
      {
        error:
          "Content Strategist execution failed",
        message:
          error instanceof Error
            ? error.message
            : "Unknown Content Strategist error",
        processingTimeMs:
          Date.now() - startedAt,
      },
      {
        status: 500,
      },
    );
  }
}
