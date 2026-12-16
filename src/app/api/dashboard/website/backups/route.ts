import { NextResponse } from "next/server";

import {
  findBackupCreators,
  findContentAuthors,
  type ContentAuthor,
} from "@/lib/admin-audit";
import { db } from "@/lib/db";
import { requireAdminUser } from "@/lib/require-admin";
import { listBackups } from "@/lib/website-content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const backups = await listBackups();

  // Who saved each backup's content, and whose save replaced it. Both come
  // from admin_audit_log, which only exists from 2026-12-16 on -- older
  // backups (or a DB hiccup) just come back with null, never an error.
  let authors = new Map<string, ContentAuthor>();
  let creators = new Map<string, ContentAuthor>();

  try {
    [authors, creators] = await Promise.all([
      findContentAuthors(db, backups.map((backup) => backup.version)),
      findBackupCreators(db, backups.map((backup) => backup.filename)),
    ]);
  } catch (error) {
    console.error(
      "[website/backups] audit lookup failed",
      error instanceof Error ? error.name : "unknown error",
    );
  }

  return NextResponse.json({
    backups: backups.map((backup) => ({
      ...backup,
      savedBy: authors.get(backup.version) ?? null,
      replacedBy: creators.get(backup.filename) ?? null,
    })),
  });
}
