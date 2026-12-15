import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { LEAD_STATUSES, countLeadsByStatus, listLeads, type LeadStatus } from "@/lib/leads";
import { requireAdminUser } from "@/lib/require-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin realm already (proxy.ts), but every /api/dashboard/leads/* route
// re-checks the role in code, same as /api/dashboard/website/*.
export async function GET(request: NextRequest) {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const statusParam = request.nextUrl.searchParams.get("status");
  const status =
    statusParam && (LEAD_STATUSES as readonly string[]).includes(statusParam)
      ? (statusParam as LeadStatus)
      : null;

  if (statusParam && !status) {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 });
  }

  const page = Number(request.nextUrl.searchParams.get("page") ?? "1");

  const [list, counts] = await Promise.all([
    listLeads(db, { status, page }),
    countLeadsByStatus(db),
  ]);

  return NextResponse.json({ ...list, counts });
}
