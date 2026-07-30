import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth-session";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const user = await getCurrentUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (user.tenantId === null) {
    return NextResponse.json({ error: "Owner account has no tenant" }, { status: 403 });
  }

  await db.query(
    `UPDATE tenants SET onboarding_completed_at = NOW() WHERE id = $1;`,
    [user.tenantId],
  );

  return NextResponse.json({ message: "ข้ามขั้นตอนแล้ว" });
}
