import { NextRequest, NextResponse } from "next/server";

import { recordAuditSafely } from "@/lib/admin-audit";
import { db } from "@/lib/db";
import { requireAdminUser } from "@/lib/require-admin";
import {
  BackupNotFoundError,
  ContentParseError,
  restoreBackup,
} from "@/lib/website-content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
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

  const filename =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).filename
      : null;

  if (typeof filename !== "string" || filename.length === 0) {
    return NextResponse.json(
      { error: "Validation error", message: "ต้องส่ง filename ของ backup ที่จะย้อนกลับไปใช้" },
      { status: 400 },
    );
  }

  try {
    const result = await restoreBackup(filename);

    await recordAuditSafely(db, {
      userId: user.id,
      action: "website.restore",
      target: "content.js",
      detail: {
        restoredFrom: filename,
        version: result.version,
        previousVersion: result.previousVersion,
        backup: result.backup,
      },
    });

    return NextResponse.json({ version: result.version });
  } catch (error) {
    if (error instanceof ContentParseError) {
      return NextResponse.json(
        { error: "Validation error", message: error.message },
        { status: 400 },
      );
    }

    if (error instanceof BackupNotFoundError) {
      return NextResponse.json(
        { error: "Not found", message: error.message },
        { status: 404 },
      );
    }

    throw error;
  }
}
