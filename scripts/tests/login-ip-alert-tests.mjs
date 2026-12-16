// Tests for the admin new-IP login alert: the REAL src/lib/login-ip-alert.ts
// and the real migration (20261216_create_admin_login_ips.sql) on a
// throwaway database with a minimal stand-in users table.
//
//   DB_NAME=n8n_audit_test DB_HOST=127.0.0.1 DB_USER=... DB_PASSWORD=... \
//     node --experimental-strip-types scripts/tests/login-ip-alert-tests.mjs
//
// Refuses to run unless DB_NAME ends in "_test". No network calls.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

globalThis.fetch = () => {
  throw new Error("Network call attempted during test run");
};

const dbName = process.env.DB_NAME || "";
if (!dbName.endsWith("_test")) {
  console.error(`Refusing to run: DB_NAME must end in _test (got "${dbName}")`);
  process.exit(2);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const alert = await import(path.join(root, "src/lib/login-ip-alert.ts"));
const pool = new pg.Pool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "n8n",
  password: process.env.DB_PASSWORD || "",
  database: dbName,
});

let pass = 0;
let fail = 0;
function assert(name, cond, detail = "") {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail ? ` -- ${detail}` : ""}`); }
}

const SECRET = "s".repeat(40);

// ---- hashLoginIp ----------------------------------------------------------
const h1 = alert.hashLoginIp("203.0.113.7", SECRET);
assert("hash: 64 hex chars", /^[0-9a-f]{64}$/.test(h1 ?? ""));
assert("hash: deterministic", alert.hashLoginIp("203.0.113.7", SECRET) === h1);
assert("hash: trims/lowercases", alert.hashLoginIp(" 2001:DB8::1 ", SECRET) === alert.hashLoginIp("2001:db8::1", SECRET));
assert("hash: different IP -> different hash", alert.hashLoginIp("203.0.113.8", SECRET) !== h1);
assert("hash: different secret -> different hash", alert.hashLoginIp("203.0.113.7", "t".repeat(40)) !== h1);
assert("hash: not the raw IP or plain sha256", !h1.includes("203") && h1 !== "e1b2a7d4");
assert("hash: missing secret -> null", alert.hashLoginIp("203.0.113.7", undefined) === null);
assert("hash: short secret -> null", alert.hashLoginIp("203.0.113.7", "short") === null);
assert("hash: 'unknown' IP -> null", alert.hashLoginIp("unknown", SECRET) === null);
assert("hash: empty IP -> null", alert.hashLoginIp("  ", SECRET) === null);
assert("hash: absurdly long IP -> null", alert.hashLoginIp("1".repeat(65), SECRET) === null);

// ---- email ----------------------------------------------------------------
{
  const mail = alert.buildLoginAlertEmail({
    email: "admin@example.test",
    ip: "203.0.113.7",
    userAgent: "<script>alert(1)</script>\r\nX-Injected: 1",
    at: new Date("2026-12-16T07:00:00Z"),
  });
  assert("email: subject fixed", mail.subject === "แจ้งเตือน: admin เข้าสู่ระบบจาก IP ใหม่");
  assert("email: includes account and IP", mail.html.includes("admin@example.test") && mail.html.includes("203.0.113.7"));
  assert("email: user agent HTML-escaped", !mail.html.includes("<script>") && mail.html.includes("&lt;script&gt;"));
  assert("email: control chars stripped", !/[\r\n]/.test(mail.html));
  assert("email: Bangkok time", mail.html.includes("14:00:00"));
  const noUa = alert.buildLoginAlertEmail({ email: "a@b.c", ip: "1.2.3.4", userAgent: null, at: new Date() });
  assert("email: missing UA -> ไม่ทราบ", noUa.html.includes("ไม่ทราบ"));
}

// ---- Real migration + recordLoginIp ---------------------------------------
await pool.query("DROP TABLE IF EXISTS admin_login_ips; DROP TABLE IF EXISTS users;");
await pool.query("CREATE TABLE users (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL)");
const migration = await readFile(path.join(root, "database/migrations/20261216_create_admin_login_ips.sql"), "utf8");
await pool.query(migration);
await pool.query(migration);
assert("migration: applies twice", true);

const { rows: [u] } = await pool.query("INSERT INTO users (email) VALUES ('admin@example.test') RETURNING id");
const { rows: [u2] } = await pool.query("INSERT INTO users (email) VALUES ('other@example.test') RETURNING id");
const userId = Number(u.id);
const otherId = Number(u2.id);
const hA = alert.hashLoginIp("203.0.113.7", SECRET);
const hB = alert.hashLoginIp("198.51.100.4", SECRET);
const hC = alert.hashLoginIp("192.0.2.1", SECRET);

try {
  await pool.query("INSERT INTO admin_login_ips (user_id, ip_hash) VALUES ($1, '203.0.113.7')", [userId]);
  assert("db: raw IP rejected by CHECK", false);
} catch { assert("db: raw IP rejected by CHECK", true); }

assert("record: first login from IP A is new", (await alert.recordLoginIp(pool, userId, hA)).isNew === true);
assert("record: second login from A is not new", (await alert.recordLoginIp(pool, userId, hA)).isNew === false);
assert("record: IP B is new", (await alert.recordLoginIp(pool, userId, hB)).isNew === true);
assert("record: same IP for another user is new for them", (await alert.recordLoginIp(pool, otherId, hA)).isNew === true);

// A seen 29 days ago -> not new; B seen 31 days ago -> new again.
await pool.query("UPDATE admin_login_ips SET last_seen_at = now() - interval '29 days' WHERE user_id = $1 AND ip_hash = $2", [userId, hA]);
await pool.query("UPDATE admin_login_ips SET last_seen_at = now() - interval '31 days' WHERE user_id = $1 AND ip_hash = $2", [userId, hB]);
assert("record: seen 29 days ago -> not new", (await alert.recordLoginIp(pool, userId, hA)).isNew === false);
assert("record: seen 31 days ago -> new again", (await alert.recordLoginIp(pool, userId, hB)).isNew === true);
{
  const { rows } = await pool.query("SELECT last_seen_at > now() - interval '1 minute' AS fresh FROM admin_login_ips WHERE user_id = $1 AND ip_hash = $2", [userId, hB]);
  assert("record: re-seen IP gets last_seen refreshed", rows[0]?.fresh === true);
}

// Stale rows of the same user are cleaned up on login; other users' untouched.
await pool.query("UPDATE admin_login_ips SET last_seen_at = now() - interval '40 days' WHERE ip_hash = $1", [hA]);
await alert.recordLoginIp(pool, userId, hC);
{
  const { rows } = await pool.query("SELECT user_id, ip_hash FROM admin_login_ips ORDER BY user_id, ip_hash");
  const mine = rows.filter((r) => Number(r.user_id) === userId).map((r) => r.ip_hash);
  const theirs = rows.filter((r) => Number(r.user_id) === otherId).map((r) => r.ip_hash);
  assert("cleanup: user's stale IP A removed", !mine.includes(hA) && mine.includes(hB) && mine.includes(hC));
  assert("cleanup: other user's stale row left alone", theirs.includes(hA));
  assert("storage: no raw IPs in table", !rows.some((r) => /\d+\.\d+\.\d+\.\d+/.test(r.ip_hash)));
}

await pool.query("DELETE FROM users WHERE id = $1", [otherId]);
{
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM admin_login_ips WHERE user_id = $1", [otherId]);
  assert("users delete cascades", rows[0].n === 0);
}

await pool.query("DROP TABLE IF EXISTS admin_login_ips; DROP TABLE IF EXISTS users;");
await pool.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
