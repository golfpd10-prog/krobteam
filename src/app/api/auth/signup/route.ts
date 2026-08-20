import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";

import { getAppUrl } from "@/lib/app-url";
import { createVerificationToken } from "@/lib/email-verification";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { createRateLimiter, getClientKey } from "@/lib/rate-limit";
import { sendEmail, EmailSendError } from "@/lib/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const signupRateLimiter = createRateLimiter(60 * 60 * 1000, 5);

const MIN_PASSWORD_LENGTH = 8;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Agenda CMO auto-publish worker, Round 3 corrective audit (2026-08-24):
// this domain is reserved for the worker's own lazily-created per-tenant
// system users (agenda-cmo-worker+{tenantId}@system.internal, see
// getOrCreateSystemUserForTenant in agenda-cmo-publish-execution.ts).
// Without this check, anyone could sign up with that exact email BEFORE
// a tenant's worker ever runs, creating a real, login-capable account
// that getOrCreateSystemUserForTenant would then mistake for its own
// system user -- a genuine cross-tenant misattribution risk found during
// audit, not a hypothetical. Rejected here so the email can never be
// claimed by a real signup in the first place; getOrCreateSystemUserForTenant
// still independently verifies any row it finds actually looks like a
// system user (tenant-scoped lookup + shape check) as defense in depth.
const RESERVED_EMAIL_DOMAIN = "@system.internal";

type SignupRequestBody = {
  businessName?: unknown;
  email?: unknown;
  password?: unknown;
  phone?: unknown;
};

function slugify(businessName: string): string {
  const base = businessName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return base || "tenant";
}

async function insertTenantWithUniqueSlug(
  client: PoolClient,
  businessName: string,
): Promise<{ id: number; tenantId: string }> {
  const baseSlug = slugify(businessName);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidateSlug =
      attempt === 0
        ? baseSlug
        : `${baseSlug}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      const result = await client.query<{ id: string; tenant_id: string }>(
        `INSERT INTO tenants (tenant_id, tenant_name)
         VALUES ($1, $2)
         RETURNING id, tenant_id;`,
        [candidateSlug, businessName],
      );

      const row = result.rows[0];

      if (!row) {
        throw new Error("Tenant was not created");
      }

      return { id: Number(row.id), tenantId: row.tenant_id };
    } catch (error) {
      const isUniqueViolation =
        error instanceof Error &&
        "code" in error &&
        (error as { code: string }).code === "23505";

      if (!isUniqueViolation || attempt === 4) {
        throw error;
      }
    }
  }

  throw new Error("Could not generate a unique tenant slug");
}

function verificationEmailHtml(verifyUrl: string): string {
  return `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h2>ยืนยันอีเมลของคุณ</h2>
      <p>ขอบคุณที่สมัครใช้งาน KrobTeam กรุณากดลิงก์ด้านล่างเพื่อยืนยันอีเมลและเริ่มใช้งาน (ลิงก์นี้จะหมดอายุภายใน 24 ชั่วโมง)</p>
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
  const rateLimit = signupRateLimiter.check(clientKey);

  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: "Too many attempts",
        message: "สมัครสมาชิกบ่อยเกินไป กรุณาลองใหม่ภายหลัง",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rateLimit.retryAfterSeconds ?? 0),
        },
      },
    );
  }

  let body: SignupRequestBody;

  try {
    body = (await request.json()) as SignupRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", message: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const businessName =
    typeof body.businessName === "string" ? body.businessName.trim() : "";
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const phone =
    typeof body.phone === "string" && body.phone.trim() !== ""
      ? body.phone.trim()
      : null;

  if (!businessName) {
    return NextResponse.json(
      { error: "Validation error", message: "กรุณากรอกชื่อร้านหรือธุรกิจ" },
      { status: 400 },
    );
  }

  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json(
      { error: "Validation error", message: "กรุณากรอกอีเมลให้ถูกต้อง" },
      { status: 400 },
    );
  }

  if (email.endsWith(RESERVED_EMAIL_DOMAIN)) {
    return NextResponse.json(
      { error: "Validation error", message: "กรุณากรอกอีเมลให้ถูกต้อง" },
      { status: 400 },
    );
  }

  if (password.length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `รหัสผ่านต้องมีอย่างน้อย ${MIN_PASSWORD_LENGTH} ตัวอักษร`,
      },
      { status: 400 },
    );
  }

  signupRateLimiter.record(clientKey);

  const existing = await db.query(
    `SELECT id FROM users WHERE email = $1 LIMIT 1;`,
    [email],
  );

  if (existing.rows[0]) {
    return NextResponse.json(
      {
        error: "Email already registered",
        message: "อีเมลนี้ถูกใช้สมัครไว้แล้ว",
      },
      { status: 409 },
    );
  }

  const passwordHash = await hashPassword(password);

  const client = await db.connect();
  let transactionActive = false;
  let createdUserId: number;

  try {
    await client.query("BEGIN");
    transactionActive = true;

    const tenant = await insertTenantWithUniqueSlug(client, businessName);

    if (phone !== null) {
      await client.query(
        `UPDATE tenants SET contact_phone = $1 WHERE id = $2;`,
        [phone, tenant.id],
      );
    }

    const userResult = await client.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, role, tenant_id, status, email_verified)
       VALUES ($1, $2, 'owner', $3, 'active', false)
       RETURNING id;`,
      [email, passwordHash, tenant.id],
    );

    const userRow = userResult.rows[0];

    if (!userRow) {
      throw new Error("User was not created");
    }

    createdUserId = Number(userRow.id);

    await client.query(
      `INSERT INTO knowledge_bases (tenant_id, kb_name, kb_description, status)
       VALUES ($1, 'Company Knowledge', 'Main Knowledge Base', 'active');`,
      [tenant.id],
    );

    await client.query("COMMIT");
    transactionActive = false;
  } catch (error) {
    if (transactionActive) {
      await client.query("ROLLBACK").catch(() => undefined);
    }

    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code: string }).code === "23505"
    ) {
      return NextResponse.json(
        {
          error: "Email already registered",
          message: "อีเมลนี้ถูกใช้สมัครไว้แล้ว",
        },
        { status: 409 },
      );
    }

    console.error("Signup failed:", error);

    return NextResponse.json(
      { error: "Database Error", message: "เกิดข้อผิดพลาดระหว่างสมัครสมาชิก" },
      { status: 500 },
    );
  } finally {
    client.release();
  }

  const { token } = await createVerificationToken(createdUserId);
  const verifyUrl = `${getAppUrl(request)}/api/auth/verify-email?token=${token}`;

  let emailSent = true;

  try {
    await sendEmail({
      to: email,
      subject: "ยืนยันอีเมลของคุณ - KrobTeam",
      html: verificationEmailHtml(verifyUrl),
    });
  } catch (error) {
    emailSent = false;

    // Never let the raw error (which can echo back request details) reach
    // logs verbatim if it originated from our own thrown message containing
    // sensitive data -- EmailSendError messages here only ever contain
    // Resend's HTTP status/body, never the API key or the token itself.
    console.error(
      "Signup verification email failed to send:",
      error instanceof EmailSendError ? error.message : error,
    );
  }

  return NextResponse.json(
    {
      message: emailSent
        ? "สมัครสมาชิกสำเร็จ กรุณายืนยันอีเมลของคุณ"
        : "สมัครสมาชิกสำเร็จ แต่ส่งอีเมลยืนยันไม่สำเร็จ กรุณากดส่งอีเมลยืนยันอีกครั้ง",
      emailSent,
    },
    { status: 201 },
  );
}
