import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { deleteLead, parseLeadId, updateLead, validateLeadUpdate } from "@/lib/leads";
import { requireAdminUser } from "@/lib/require-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const id = parseLeadId((await params).id);
  if (id === null) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON" }, { status: 400 });
  }

  const result = validateLeadUpdate(body);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  const lead = await updateLead(db, id, result.update);
  if (!lead) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({ lead });
}

// Hard delete (PDPA erasure requests, test entries) -- the UI asks for
// confirmation first. No soft-delete column on purpose: an erased lead
// must actually be gone.
export async function DELETE(_request: NextRequest, { params }: RouteContext) {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const id = parseLeadId((await params).id);
  if (id === null) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }

  if (!(await deleteLead(db, id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  console.log(`[dashboard/leads] lead ${id} deleted by admin user ${user.id}`);
  return NextResponse.json({ ok: true });
}
