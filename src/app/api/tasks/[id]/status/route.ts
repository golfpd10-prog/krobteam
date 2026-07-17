import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";

const STATUS_VALUES = [
  "open",
  "in_progress",
  "waiting_approval",
  "done",
  "cancelled",
] as const;

type TaskStatus = (typeof STATUS_VALUES)[number];

type StatusRequestBody = {
  status?: unknown;
};

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

function parsePositiveInteger(value: unknown): number | null {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
  ) {
    return value;
  }

  if (typeof value === "string") {
    const normalizedValue = value.trim();

    if (!/^\d+$/.test(normalizedValue)) {
      return null;
    }

    const parsedValue = Number(normalizedValue);

    if (Number.isSafeInteger(parsedValue) && parsedValue > 0) {
      return parsedValue;
    }
  }

  return null;
}

export async function PATCH(
  request: NextRequest,
  { params }: PageProps,
) {
  try {
    const { id } = await params;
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

    let body: StatusRequestBody;

    try {
      body = (await request.json()) as StatusRequestBody;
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

    const status =
      typeof body.status === "string" &&
      (STATUS_VALUES as readonly string[]).includes(body.status)
        ? (body.status as TaskStatus)
        : null;

    if (!status) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: `status must be one of: ${STATUS_VALUES.join(", ")}`,
        },
        {
          status: 400,
        },
      );
    }

    const result = await db.query(
      `
        UPDATE tasks
        SET status = $1, updated_at = NOW()
        WHERE id = $2
        RETURNING id, status, updated_at;
      `,
      [status, taskId],
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        {
          error: "Task not found",
        },
        {
          status: 404,
        },
      );
    }

    return NextResponse.json({
      task: result.rows[0],
    });
  } catch (error) {
    console.error("Task status PATCH API error:", error);

    return NextResponse.json(
      {
        error: "Database Error",
      },
      {
        status: 500,
      },
    );
  }
}
