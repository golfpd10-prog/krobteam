import {
  NextRequest,
  NextResponse,
} from "next/server";

import { runMarketingWorkflow } from "@/lib/marketing-workflow";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

type RequestBody = {
  knowledgeBaseId?: unknown;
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
      body =
        (await request.json()) as RequestBody;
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
      parsePositiveInteger(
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

    const result =
      await runMarketingWorkflow({
        taskId,
        knowledgeBaseId,
      });

    return NextResponse.json({
      result,
      processingTimeMs:
        Date.now() - startedAt,
    });
  } catch (error) {
    console.error(
      "Marketing Workflow API error:",
      error,
    );

    const message =
      error instanceof Error
        ? error.message
        : "Unknown Marketing Workflow error";

    const status =
      message === "Task not found"
        ? 404
        : message.includes(
              "Marketing Manager Analysis",
            ) ||
            message.includes("already running") ||
            message.includes("waiting for approval") ||
            message.includes("approval was")
          ? 409
          : 500;

    return NextResponse.json(
      {
        error:
          "Marketing Workflow execution failed",
        message,
        processingTimeMs:
          Date.now() - startedAt,
      },
      {
        status,
      },
    );
  }
}
