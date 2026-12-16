import { NextRequest, NextResponse } from "next/server";

import { recordAuditSafely } from "@/lib/admin-audit";
import { db } from "@/lib/db";
import { requireAdminUser } from "@/lib/require-admin";
import {
  ContentParseError,
  VersionConflictError,
  readStudioContent,
  validateWebsitePayload,
  writeStudioContent,
} from "@/lib/website-content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Both role-gated already by proxy.ts (this path isn't under /app/*, so a
// non-admin session never reaches here at all -- see proxy.ts's Admin
// realm branch), but the plan this feature was approved under explicitly
// calls for a second, in-code check on every route under
// /api/dashboard/website/*. requireAdminUser() is that check.
export async function GET() {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const { payload, version } = await readStudioContent();

    return NextResponse.json({
      featuredPortfolioBrands: payload.featuredPortfolioBrands,
      studio: payload.studio,
      version,
    });
  } catch (error) {
    if (error instanceof ContentParseError) {
      return NextResponse.json(
        { error: "Content Error", message: error.message },
        { status: 500 },
      );
    }

    throw error;
  }
}

export async function PUT(request: NextRequest) {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Validation error", message: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  if (typeof body !== "object" || body === null) {
    return NextResponse.json(
      { error: "Validation error", message: "Invalid request body" },
      { status: 400 },
    );
  }

  const { version, ...payloadCandidate } = body as Record<string, unknown>;

  if (typeof version !== "string" || version.length === 0) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "ต้องส่ง version ของเนื้อหาที่กำลังแก้ไขมาด้วย",
      },
      { status: 400 },
    );
  }

  const validation = validateWebsitePayload(payloadCandidate);

  if (!validation.ok) {
    return NextResponse.json(
      { error: "Validation error", message: validation.errors.join(", "), errors: validation.errors },
      { status: 400 },
    );
  }

  try {
    const result = await writeStudioContent(validation.value, version);

    await recordAuditSafely(db, {
      userId: user.id,
      action: "website.save",
      target: "content.js",
      detail: {
        version: result.version,
        previousVersion: result.previousVersion,
        backup: result.backup,
      },
    });

    return NextResponse.json({
      version: result.version,
      jsonLd: result.jsonLd,
    });
  } catch (error) {
    if (error instanceof VersionConflictError) {
      return NextResponse.json(
        { error: "Conflict", message: error.message },
        { status: 409 },
      );
    }

    throw error;
  }
}
