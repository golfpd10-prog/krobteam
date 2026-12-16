import { after, NextRequest, NextResponse } from "next/server";

import {
  createSession,
  SESSION_COOKIE_NAME,
  type UserRole,
} from "@/lib/auth-session";
import { db } from "@/lib/db";
import {
  buildLoginAlertEmail,
  hashLoginIp,
  recordLoginIp,
} from "@/lib/login-ip-alert";
import { sendEmail } from "@/lib/resend";
import { createRateLimiter, getClientKey } from "@/lib/rate-limit";
import { verifyPassword } from "@/lib/password";

const loginRateLimiter = createRateLimiter(15 * 60 * 1000, 5);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type LoginRequestBody = {
  email?: unknown;
  password?: unknown;
};

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  role: UserRole;
  status: string;
  email_verified: boolean;
};

function invalidCredentialsResponse(clientKey: string) {
  loginRateLimiter.record(clientKey);

  return NextResponse.json(
    {
      error: "Invalid credentials",
      message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง",
    },
    { status: 401 },
  );
}

// Admin-only: email ALERT_EMAIL_TO when an admin logs in from an IP not
// seen for that account in 30 days (src/lib/login-ip-alert.ts). Runs after
// the response, so it can never slow down or break the login. Logs carry
// the user id only -- never the IP, its hash or the email address.
function scheduleNewIpAlert(request: NextRequest, userId: number, email: string) {
  const ip = getClientKey(request);
  const userAgent = request.headers.get("user-agent");
  const at = new Date();

  after(async () => {
    try {
      const ipHash = hashLoginIp(ip, process.env.LOGIN_IP_HASH_SECRET);
      const alertTo = process.env.ALERT_EMAIL_TO?.trim();

      if (!ipHash || !alertTo) {
        console.error(
          `[auth/login] new-IP alert skipped for user ${userId}: ${ipHash ? "ALERT_EMAIL_TO" : "LOGIN_IP_HASH_SECRET or client IP"} unavailable`,
        );
        return;
      }

      const { isNew } = await recordLoginIp(db, userId, ipHash);

      if (!isNew) {
        return;
      }

      const { id: messageId } = await sendEmail({
        to: alertTo,
        ...buildLoginAlertEmail({ email, ip, userAgent, at }),
      });
      console.log(
        `[auth/login] new-IP alert sent for user ${userId} (resend id ${messageId ?? "unknown"})`,
      );
    } catch (error) {
      console.error(
        `[auth/login] new-IP alert failed for user ${userId}`,
        error instanceof Error ? error.name : "unknown error",
      );
    }
  });
}

export async function POST(request: NextRequest) {
  const clientKey = getClientKey(request);
  const rateLimit = loginRateLimiter.check(clientKey);

  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: "Too many attempts",
        message: "พยายามเข้าสู่ระบบผิดหลายครั้งเกินไป กรุณาลองใหม่ภายหลัง",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds ?? 0),
        },
      },
    );
  }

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
      SELECT id, email, password_hash, role, status, email_verified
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
    return invalidCredentialsResponse(clientKey);
  }

  const passwordValid = await verifyPassword(
    password,
    user.password_hash,
  );

  if (!passwordValid) {
    return invalidCredentialsResponse(clientKey);
  }

  if (!user.email_verified) {
    loginRateLimiter.record(clientKey);

    return NextResponse.json(
      {
        error: "Email not verified",
        message: "กรุณายืนยันอีเมลก่อนเข้าใช้งาน",
        requiresVerification: true,
      },
      { status: 403 },
    );
  }

  loginRateLimiter.clear(clientKey);

  const { token, expiresAt } = await createSession(
    Number(user.id),
  );

  if (user.role === "admin") {
    scheduleNewIpAlert(request, Number(user.id), user.email);
  }

  const response = NextResponse.json({
    role: user.role,
    // Admin's dashboard used to live at "/" -- moved to "/dashboard" on
    // 2026-12-03 when krobteam.com's bare "/" became Caddy's static
    // agency-site handle (see src/app/dashboard/page.tsx), making the
    // old root path permanently unreachable through the reverse proxy.
    redirectTo: user.role === "owner" ? "/app" : "/dashboard",
  });

  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    secure: true,
  });

  return response;
}
