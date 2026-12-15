import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { countNewLeads } from "@/lib/leads";
import { requireAdminUser } from "@/lib/require-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Sidebar badge: number of leads still in status "new".
export async function GET() {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json({ new: await countNewLeads(db) });
}
