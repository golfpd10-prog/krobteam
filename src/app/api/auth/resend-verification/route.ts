import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import {
  createVerificationToken,
  invalidatePendingTokens,
} from "@/lib/email-verification";
import { createRateLimiter, getClientKey } from "@/lib/rate-limit";
import { EmailSendError, sendEmail } from "@/lib/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const resendRateLimiter = createRateLimiter(60 * 60 * 1000, 5);

type ResendRequestBody = {
  email?: unknown;
};

function verificationEmailHtml(verifyUrl: string): string {
  return `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>ยืนยันอีเมลของคุณ</h2>
      <p>กรุณากดลิงก์ด้านล่างเพื่อยืนยันอีเมลและเริ่มใช้งาน KrobTeam (ลิงก์นี้จะหมดอายุภายใน 24 ชั่วโมง)</p>
      <p>
        <a href="${verifyUrl}" style="display: inline-block; background: #059669; color: #fff; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-weight: bold;">
          ยืนยันอีเมล
        </a>
      </p>
      <p style="color: #64748b; font-size: 13px;">หากปุ่มด้านบนกดไม่ได้ ให้คัดลอกลิงก์นี้ไปวางในเบราว์เซอร์: ${verifyUrl}</p>
    </div>
  `;
}

export async function POST(request: NextRequest) {
  const clientKey = getClientKey(request);
  const rateLimit = resendRateLimiter.check(clientKey);

  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: "Too many attempts",
        message: "ขอส่งอีเมลยืนยันบ่อยเกินไป กรุณาลองใหม่ภายหลัง",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds ?? 0),
        },
      },
    );
  }

  resendRateLimiter.record(clientKey);

  let body: ResendRequestBody;

  try {
    body = (await request.json()) as ResendRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", message: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  // Generic response either way -- don't reveal whether the account exists
  // or is already verified, matching how login already treats unknown vs
  // known accounts.
  const genericResponse = NextResponse.json({
    message: "หากอีเมลนี้อยู่ในระบบและยังไม่ยืนยัน เราได้ส่งอีเมลยืนยันไปให้แล้ว",
  });

  if (!email) {
    return genericResponse;
  }

  const result = await db.query<{ id: string; email_verified: boolean }>(
    `SELECT id, email_verified FROM users WHERE email = $1 AND status = 'active' LIMIT 1;`,
    [email],
  );

  const user = result.rows[0];

  if (!user || user.email_verified) {
    return genericResponse;
  }

  const userId = Number(user.id);

  await invalidatePendingTokens(userId);
  const { token } = await createVerificationToken(userId);
  const verifyUrl = `${getAppUrl(request)}/api/auth/verify-email?token=${token}`;

  try {
    await sendEmail({
      to: email,
      subject: "ยืนยันอีเมลของคุณ - KrobTeam",
      html: verificationEmailHtml(verifyUrl),
    });
  } catch (error) {
    console.error(
      "Resend-verification email failed to send:",
      error instanceof EmailSendError ? error.message : error,
    );
  }

  return genericResponse;
}
