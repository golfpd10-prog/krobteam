import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth-session";
import { addCredits } from "@/lib/credits";

export const dynamic = "force-dynamic";

// Backs the Admin-only manual top-up page (src/app/studio-credits/page.tsx
// -- see its own comment for why this is manual/Admin-only rather than an
// Owner-facing request flow). This route path isn't under /api/app/*, so
// proxy.ts's default Admin-realm gate already blocks non-admin sessions
// before this ever runs -- the role check below is defense in depth, same
// rationale as OwnerLayout's own re-check of requireOwnerUser().
export async function POST(request: NextRequest) {
  const user = await getCurrentUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: { tenantId?: unknown; amount?: unknown };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const tenantId =
    typeof body.tenantId === "number" && Number.isSafeInteger(body.tenantId)
      ? body.tenantId
      : null;

  const amount =
    typeof body.amount === "number" && Number.isSafeInteger(body.amount)
      ? body.amount
      : null;

  if (!tenantId || tenantId <= 0) {
    return NextResponse.json(
      { error: "Validation error", message: "tenantId is required" },
      { status: 400 },
    );
  }

  if (!amount || amount <= 0) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "amount must be a positive integer",
      },
      { status: 400 },
    );
  }

  const balance = await addCredits(tenantId, amount, "topup");

  return NextResponse.json({ ok: true, balance });
}
