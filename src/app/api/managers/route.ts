import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";

type ManagerRow = {
  id: number;
  tenant_id: number;
  name: string;
  role: string | null;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
};

type ManagerRequestBody = {
  tenantId?: unknown;
  name?: unknown;
  role?: unknown;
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

export async function GET(request: NextRequest) {
  try {
    const tenantId = parsePositiveInteger(
      request.nextUrl.searchParams.get("tenantId"),
    );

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

    const result = await db.query<ManagerRow>(
      `
        SELECT
          id,
          tenant_id,
          name,
          role,
          status,
          created_at,
          updated_at
        FROM managers
        WHERE tenant_id = $1
          AND status = 'active'
        ORDER BY name ASC;
      `,
      [tenantId],
    );

    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("Managers GET API error:", error);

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

export async function POST(request: NextRequest) {
  try {
    let body: ManagerRequestBody;

    try {
      body = (await request.json()) as ManagerRequestBody;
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

    const name =
      typeof body.name === "string" ? body.name.trim() : "";

    if (!name) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "name is required",
        },
        {
          status: 400,
        },
      );
    }

    const role =
      typeof body.role === "string" && body.role.trim()
        ? body.role.trim()
        : null;

    const result = await db.query<ManagerRow>(
      `
        INSERT INTO managers (tenant_id, name, role)
        VALUES ($1, $2, $3)
        ON CONFLICT (tenant_id, name)
        DO UPDATE SET
          role = COALESCE(EXCLUDED.role, managers.role),
          status = 'active',
          updated_at = NOW()
        RETURNING
          id,
          tenant_id,
          name,
          role,
          status,
          created_at,
          updated_at;
      `,
      [tenantId, name, role],
    );

    return NextResponse.json(
      {
        manager: result.rows[0],
      },
      {
        status: 201,
      },
    );
  } catch (error) {
    console.error("Managers POST API error:", error);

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
