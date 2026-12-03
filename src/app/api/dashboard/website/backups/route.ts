import { NextResponse } from "next/server";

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

  return NextResponse.json({ backups });
}
