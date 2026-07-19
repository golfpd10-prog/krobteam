import { NextRequest, NextResponse } from "next/server";

import {
  createSession,
  SESSION_COOKIE_NAME,
  type UserRole,
} from "@/lib/auth-session";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type LoginRequestBody = {
  email?: unknown;
  password?: unknown;
};

type UserRow = {
  id: string;
  password_hash: string;
  role: UserRole;
  status: string;
};

function invalidCredentialsResponse() {
  return NextResponse.json(
    {
      error: "Invalid credentials",
      message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง",
    },
    { status: 401 },
  );
}

export async function POST(request: NextRequest) {
  let body: LoginRequestBody;

  try {
    body = (await request.json()) as LoginRequestBody;
  } catch {
    return NextResponse.json(
      {
        error: "Invalid request body",
        message: "Request body must be valid JSON",
      },
      { status: 400 },
    );
  }

  const email =
    typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";

  const password =
    typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "กรุณากรอกอีเมลและรหัสผ่าน",
      },
      { status: 400 },
    );
  }

  const result = await db.query<UserRow>(
    `
      SELECT id, password_hash, role, status
      FROM users
      WHERE email = $1
      LIMIT 1;
    `,
    [email],
  );

  const user = result.rows[0];

  // Same generic error whether the email doesn't exist or the password is
  // wrong -- don't let the response leak which one it was.
  if (!user || user.status !== "active") {
    return invalidCredentialsResponse();
  }

  const passwordValid = await verifyPassword(
    password,
    user.password_hash,
  );

  if (!passwordValid) {
    return invalidCredentialsResponse();
  }

  const { token, expiresAt } = await createSession(
    Number(user.id),
  );

  const response = NextResponse.json({
    role: user.role,
    redirectTo: user.role === "owner" ? "/app" : "/",
  });

  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    // No `secure` flag -- this app is currently served over plain HTTP with
    // no TLS/reverse proxy in front. Setting Secure here would make the
    // browser silently refuse to ever send the cookie back, breaking login
    // entirely. Revisit once HTTPS is in place in front of this app.
  });

  return response;
}
