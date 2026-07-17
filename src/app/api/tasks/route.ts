import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";

const SOURCE_VALUES = ["secretary_mali", "manual"] as const;

type TaskSource = (typeof SOURCE_VALUES)[number];

type TaskStatus =
  | "open"
  | "in_progress"
  | "waiting_approval"
  | "done"
  | "cancelled";

type TaskRow = {
  id: number;
  tenant_id: number;
  tenant_name: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  manager_id: number | null;
  manager_name: string | null;
  source: TaskSource;
  created_at: string;
  updated_at: string;
};

type TaskRequestBody = {
  tenantId?: unknown;
  title?: unknown;
  description?: unknown;
  managerId?: unknown;
  source?: unknown;
};

type TenantRow = {
  id: string;
  status: string;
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

async function getTenant(tenantId: number): Promise<TenantRow | null> {
  const result = await db.query<TenantRow>(
    `
      SELECT id, status
      FROM tenants
      WHERE id = $1
      LIMIT 1;
    `,
    [tenantId],
  );

  return result.rows[0] ?? null;
}

export async function POST(request: NextRequest) {
  try {
    let body: TaskRequestBody;

    try {
      body = (await request.json()) as TaskRequestBody;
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

    const tenantId = parsePositiveInteger(body.tenantId);

    if (tenantId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "tenantId must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    const title =
      typeof body.title === "string" ? body.title.trim() : "";

    if (!title) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "title is required",
        },
        {
          status: 400,
        },
      );
    }

    const description =
      typeof body.description === "string" &&
      body.description.trim()
        ? body.description.trim()
        : null;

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
          message: "managerId must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    const source: TaskSource =
      typeof body.source === "string" &&
      (SOURCE_VALUES as readonly string[]).includes(body.source)
        ? (body.source as TaskSource)
        : "manual";

    const tenant = await getTenant(tenantId);

    if (!tenant || tenant.status !== "active") {
      return NextResponse.json(
        {
          error: "Tenant not found",
          message: "Active tenant could not be found",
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
        [managerId, tenantId],
      );

      if (managerCheck.rows.length === 0) {
        return NextResponse.json(
          {
            error: "Validation error",
            message:
              "managerId does not belong to the given tenant",
          },
          {
            status: 400,
          },
        );
      }
    }

    const result = await db.query<TaskRow>(
      `
        WITH inserted_task AS (
          INSERT INTO tasks (
            tenant_id,
            title,
            description,
            manager_id,
            source
          )
          VALUES ($1, $2, $3, $4, $5)
          RETURNING *
        )
        SELECT
          inserted_task.id,
          inserted_task.tenant_id,
          tenants.tenant_name,
          inserted_task.title,
          inserted_task.description,
          inserted_task.status,
          inserted_task.manager_id,
          managers.name AS manager_name,
          inserted_task.source,
          inserted_task.created_at,
          inserted_task.updated_at
        FROM inserted_task
        JOIN tenants ON tenants.id = inserted_task.tenant_id
        LEFT JOIN managers ON managers.id = inserted_task.manager_id;
      `,
      [tenantId, title, description, managerId, source],
    );

    return NextResponse.json(
      {
        task: result.rows[0],
      },
      {
        status: 201,
      },
    );
  } catch (error) {
    console.error("Tasks POST API error:", error);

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
