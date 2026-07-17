import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";

type AssignRequestBody = {
  managerId?: unknown;
};

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

type TaskTenantRow = {
  tenant_id: number;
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

    let body: AssignRequestBody;

    try {
      body = (await request.json()) as AssignRequestBody;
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

    const managerId =
      body.managerId === undefined ||
      body.managerId === null ||
      body.managerId === ""
        ? null
        : parsePositiveInteger(body.managerId);

    if (
      body.managerId !== undefined &&
      body.managerId !== null &&
      body.managerId !== "" &&
      managerId === null
    ) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "managerId must be a positive integer or null",
        },
        {
          status: 400,
        },
      );
    }

    const taskResult = await db.query<TaskTenantRow>(
      `
        SELECT tenant_id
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

    if (managerId !== null) {
      const managerCheck = await db.query(
        `
          SELECT id
          FROM managers
          WHERE id = $1
            AND tenant_id = $2
          LIMIT 1;
        `,
        [managerId, task.tenant_id],
      );

      if (managerCheck.rows.length === 0) {
        return NextResponse.json(
          {
            error: "Validation error",
            message:
              "managerId does not belong to this task's tenant",
          },
          {
            status: 400,
          },
        );
      }
    }

    const result = await db.query(
      `
        UPDATE tasks
        SET manager_id = $1, updated_at = NOW()
        WHERE id = $2
        RETURNING id, manager_id, updated_at;
      `,
      [managerId, taskId],
    );

    return NextResponse.json({
      task: result.rows[0],
    });
  } catch (error) {
    console.error("Task assign PATCH API error:", error);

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
