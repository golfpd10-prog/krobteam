import { createHash, randomBytes } from "node:crypto";

import { cookies } from "next/headers";

import { db } from "@/lib/db";

export const SESSION_COOKIE_NAME = "krobteam_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type UserRole = "owner" | "admin";

export type SessionUser = {
  id: number;
  email: string;
  role: UserRole;
  tenantId: number | null;
};

type UserSessionRow = {
  id: string;
  email: string;
  role: UserRole;
  tenant_id: string | null;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  userId: number,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.query(
    `
      INSERT INTO user_sessions (token_hash, user_id, expires_at)
      VALUES ($1, $2, $3);
    `,
    [hashToken(token), userId, expiresAt],
  );

  return { token, expiresAt };
}

export async function getSessionUser(
  token: string,
): Promise<SessionUser | null> {
  const result = await db.query<UserSessionRow>(
    `
      SELECT users.id, users.email, users.role, users.tenant_id
      FROM user_sessions
      JOIN users ON users.id = user_sessions.user_id
      WHERE user_sessions.token_hash = $1
        AND user_sessions.expires_at > NOW()
        AND users.status = 'active'
      LIMIT 1;
    `,
    [hashToken(token)],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  return {
    id: Number(row.id),
    email: row.email,
    role: row.role,
    tenantId:
      row.tenant_id === null ? null : Number(row.tenant_id),
  };
}

export async function deleteSession(
  token: string,
): Promise<void> {
  await db.query(
    `DELETE FROM user_sessions WHERE token_hash = $1;`,
    [hashToken(token)],
  );
}

// Convenience for Server Components/layouts that just need to know who's
// logged in (e.g. Topbar) -- proxy.ts does its own cookie read separately
// since it can't import next/headers.
export async function getCurrentUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (!token) {
    return null;
  }

  return getSessionUser(token);
}
