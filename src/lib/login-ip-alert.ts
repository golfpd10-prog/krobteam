// "Admin logged in from a new IP" email alert (2026-12-16). Pure module (no
// "@/..." or Next imports) so scripts/tests can run it under plain Node.
//
// POST /api/auth/login calls checkLoginIp() after a successful admin login,
// inside after(), so it never delays or fails the login itself. Only an
// HMAC-SHA256 of the IP is stored (admin_login_ips); the raw IP appears only
// in the alert email body, sent to ALERT_EMAIL_TO.
import { createHmac } from "node:crypto";

export const LOGIN_IP_WINDOW_DAYS = 30;
const MIN_SECRET_LENGTH = 32;

export type LoginIpQueryable = {
  query: (
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
};

// null when the IP is unusable (missing / "unknown" from getClientKey) or the
// secret is missing or too short to be a real key.
export function hashLoginIp(ip: string, secret: string | undefined): string | null {
  const key = secret?.trim() ?? "";
  const value = ip.trim().toLowerCase();

  if (key.length < MIN_SECRET_LENGTH || !value || value === "unknown" || value.length > 64) {
    return null;
  }

  return createHmac("sha256", key).update(value).digest("hex");
}

// Records this login's IP hash and reports whether it was new, i.e. not
// seen for this user within the last 30 days. Also drops this user's rows
// older than the window, so the table never holds stale history.
export async function recordLoginIp(
  db: LoginIpQueryable,
  userId: number,
  ipHash: string,
): Promise<{ isNew: boolean }> {
  const result = await db.query(
    `
      WITH prev AS (
        SELECT last_seen_at FROM admin_login_ips
        WHERE user_id = $1 AND ip_hash = $2
      ), up AS (
        INSERT INTO admin_login_ips (user_id, ip_hash)
        VALUES ($1, $2)
        ON CONFLICT (user_id, ip_hash) DO UPDATE SET last_seen_at = now()
        RETURNING 1
      )
      SELECT (SELECT last_seen_at FROM prev) AS prev_seen,
             (SELECT last_seen_at FROM prev) >= now() - make_interval(days => $3) AS recent,
             (SELECT count(*) FROM up) AS upserted;
    `,
    [userId, ipHash, LOGIN_IP_WINDOW_DAYS],
  );

  await db.query(
    `DELETE FROM admin_login_ips
      WHERE user_id = $1 AND ip_hash <> $2
        AND last_seen_at < now() - make_interval(days => $3)`,
    [userId, ipHash, LOGIN_IP_WINDOW_DAYS],
  );

  return { isNew: result.rows[0]?.recent !== true };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripControl(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ");
}

export function buildLoginAlertEmail(input: {
  email: string;
  ip: string;
  userAgent: string | null;
  at: Date;
}): { subject: string; html: string } {
  const when = input.at.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "long",
    timeStyle: "medium",
  });
  const email = escapeHtml(stripControl(input.email).slice(0, 200));
  const ip = escapeHtml(stripControl(input.ip).slice(0, 64));
  const userAgent = escapeHtml(stripControl(input.userAgent ?? "ไม่ทราบ").slice(0, 300));

  return {
    subject: "แจ้งเตือน: admin เข้าสู่ระบบจาก IP ใหม่",
    html: [
      "<p>มีการเข้าสู่ระบบแอดมิน KrobTeam จาก IP ที่ไม่เคยใช้ใน 30 วันที่ผ่านมา</p>",
      "<ul>",
      `<li>บัญชี: ${email}</li>`,
      `<li>IP: ${ip}</li>`,
      `<li>เบราว์เซอร์: ${userAgent}</li>`,
      `<li>เวลา: ${escapeHtml(when)} (เวลาไทย)</li>`,
      "</ul>",
      "<p>ถ้าไม่ใช่คุณ ให้เปลี่ยนรหัสผ่านทันทีและแจ้งทีมดูแลระบบ</p>",
    ].join(""),
  };
}
