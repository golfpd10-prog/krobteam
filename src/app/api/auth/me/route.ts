import { NextRequest, NextResponse } from "next/server";

import { getSessionUser, SESSION_COOKIE_NAME } from "@/lib/auth-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const user = token ? await getSessionUser(token) : null;

  return NextResponse.json({ user });
}
