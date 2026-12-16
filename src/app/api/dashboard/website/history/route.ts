import { NextRequest, NextResponse } from "next/server";

import { WEBSITE_AUDIT_ACTIONS, listAuditEntries } from "@/lib/admin-audit";
import { db } from "@/lib/db";
import { requireAdminUser } from "@/lib/require-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// "ประวัติการแก้ไข" on /dashboard/website: website.save/restore/upload rows
// from admin_audit_log, newest first, 20 per page.
export async function GET(request: NextRequest) {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const pageParam = request.nextUrl.searchParams.get("page") ?? "1";
  const page = /^[1-9][0-9]{0,5}$/.test(pageParam) ? Number(pageParam) : null;

  if (page === null) {
    return NextResponse.json(
      { error: "Validation error", message: "page ไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  const { entries, hasMore } = await listAuditEntries(db, {
    actions: WEBSITE_AUDIT_ACTIONS,
    page,
  });

  return NextResponse.json({ entries, hasMore, page });
}
