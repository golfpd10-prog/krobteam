import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { consumeVerificationToken } from "@/lib/email-verification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");

  const loginUrl = new URL("/login", getAppUrl(request));

  if (!token) {
    loginUrl.searchParams.set("verify", "missing_token");
    return NextResponse.redirect(loginUrl);
  }

  const result = await consumeVerificationToken(token);

  loginUrl.searchParams.set("verify", result.status);

  return NextResponse.redirect(loginUrl);
}
