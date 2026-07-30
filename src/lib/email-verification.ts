import { createHash, randomBytes } from "node:crypto";

import { db } from "@/lib/db";

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createVerificationToken(
  userId: number,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

  await db.query(
    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3);`,
    [userId, hashToken(token), expiresAt],
  );

  return { token, expiresAt };
}

export type VerifyTokenResult =
  | { status: "ok"; userId: number }
  | { status: "invalid" }
  | { status: "expired" }
  | { status: "already_used" };

export async function consumeVerificationToken(
  rawToken: string,
): Promise<VerifyTokenResult> {
  const result = await db.query<{
    id: string;
    user_id: string;
    expires_at: string;
    used_at: string | null;
  }>(
    `SELECT id, user_id, expires_at, used_at
     FROM email_verification_tokens
     WHERE token_hash = $1
     LIMIT 1;`,
    [hashToken(rawToken)],
  );

  const row = result.rows[0];

  if (!row) {
    return { status: "invalid" };
  }

  if (row.used_at !== null) {
    return { status: "already_used" };
  }

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return { status: "expired" };
  }

  await db.query(
    `UPDATE email_verification_tokens SET used_at = NOW() WHERE id = $1;`,
    [row.id],
  );

  await db.query(
    `UPDATE users SET email_verified = true WHERE id = $1;`,
    [row.user_id],
  );

  return { status: "ok", userId: Number(row.user_id) };
}

// Invalidates any earlier unused tokens for this user so only the most
// recently emailed link can ever be used (avoids a stale link in an old
// email silently still working after a "resend" was requested).
export async function invalidatePendingTokens(
  userId: number,
): Promise<void> {
  await db.query(
    `UPDATE email_verification_tokens
     SET used_at = NOW()
     WHERE user_id = $1 AND used_at IS NULL;`,
    [userId],
  );
}
