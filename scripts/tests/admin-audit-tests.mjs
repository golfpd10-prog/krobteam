// Tests for the admin audit log: the REAL src/lib/admin-audit.ts under plain
// Node, plus the real migration (database/migrations/20261216_create_admin_audit_log.sql)
// applied to a throwaway database with a minimal stand-in users table.
//
//   DB_NAME=n8n_audit_test DB_HOST=127.0.0.1 DB_USER=... DB_PASSWORD=... \
//     node --experimental-strip-types scripts/tests/admin-audit-tests.mjs
//
// Refuses to run unless DB_NAME ends in "_test" -- it drops and recreates
// tables. Every outbound network call is blocked.
import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

for (const mod of [http, https]) {
  mod.request = () => {
    throw new Error("Network call attempted during test run");
  };
}
globalThis.fetch = () => {
  throw new Error("Network call attempted during test run");
};

const dbName = process.env.DB_NAME || "";
if (!dbName.endsWith("_test")) {
  console.error(`Refusing to run: DB_NAME must end in _test (got "${dbName}")`);
  process.exit(2);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const audit = await import(path.join(root, "src/lib/admin-audit.ts"));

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
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.log(`FAIL: ${name}${detail ? ` -- ${detail}` : ""}`);
  }
}
async function rejectsDb(name, fn) {
  try {
    await fn();
    assert(name, false, "was accepted");
  } catch {
    assert(name, true);
  }
}

// ---- sanitizeAuditDetail (pure) -------------------------------------------
{
  const clean = audit.sanitizeAuditDetail("lead.status", {
    leadId: 7,
    from: "new",
    to: "contacted",
    name: "สมชาย ใจดี",
    phone: "0812345678",
    brief: "ข้อความลูกค้า",
    notes: "โน้ต",
  });
  assert("sanitize: lead.status keeps only leadId/from/to", JSON.stringify(Object.keys(clean).sort()) === JSON.stringify(["from", "leadId", "to"]));
  assert("sanitize: no PII survives in serialized detail", !/0812345678|สมชาย|ข้อความลูกค้า|โน้ต/.test(JSON.stringify(clean)));
}
assert("sanitize: lead.notes drops the notes text", JSON.stringify(audit.sanitizeAuditDetail("lead.notes", { leadId: 1, length: 4, notes: "abcd" })) === '{"leadId":1,"length":4}');
assert("sanitize: lead.delete keeps only leadId", JSON.stringify(audit.sanitizeAuditDetail("lead.delete", { leadId: 3, phone: "0899999999" })) === '{"leadId":3}');
assert("sanitize: nested objects dropped", JSON.stringify(audit.sanitizeAuditDetail("website.upload", { kind: { evil: 1 }, url: "/site/uploads/a.webp" })) === '{"url":"/site/uploads/a.webp"}');
assert("sanitize: arrays dropped", JSON.stringify(audit.sanitizeAuditDetail("leads.purge", { deleted: [1, 2] })) === "{}");
assert("sanitize: NaN/Infinity dropped", JSON.stringify(audit.sanitizeAuditDetail("leads.purge", { deleted: Number.NaN, cutoff: Infinity })) === "{}");
assert("sanitize: long strings capped at 200", audit.sanitizeAuditDetail("website.upload", { url: "x".repeat(500) }).url.length === 200);
assert("sanitize: non-object detail -> {}", JSON.stringify(audit.sanitizeAuditDetail("website.save", "oops")) === "{}");
assert("sanitize: array detail -> {}", JSON.stringify(audit.sanitizeAuditDetail("website.save", ["a"])) === "{}");
assert("isAuditAction: known", audit.isAuditAction("website.save"));
assert("isAuditAction: unknown", !audit.isAuditAction("website.drop"));
assert("isAuditAction: prototype key rejected", !audit.isAuditAction("toString"));
assert("website actions list", JSON.stringify(audit.WEBSITE_AUDIT_ACTIONS) === '["website.save","website.restore","website.upload"]');

// ---- Real migration -------------------------------------------------------
await pool.query("DROP TABLE IF EXISTS admin_audit_log; DROP TABLE IF EXISTS users;");
// Stand-in for the production users table (only the columns this feature reads).
await pool.query("CREATE TABLE users (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL)");
const migration = await readFile(path.join(root, "database/migrations/20261216_create_admin_audit_log.sql"), "utf8");
await pool.query(migration);
await pool.query(migration);
assert("migration: applies twice (IF NOT EXISTS)", true);

const { rows: [u1] } = await pool.query("INSERT INTO users (email) VALUES ('admin@example.test') RETURNING id");
const { rows: [u2] } = await pool.query("INSERT INTO users (email) VALUES ('other@example.test') RETURNING id");
const admin = Number(u1.id);
const other = Number(u2.id);

await rejectsDb("db: bad action format rejected", () =>
  pool.query("INSERT INTO admin_audit_log (action) VALUES ('Drop Table')"));
await rejectsDb("db: unknown user_id rejected (FK)", () =>
  pool.query("INSERT INTO admin_audit_log (user_id, action) VALUES (999999, 'website.save')"));
await rejectsDb("db: target over 200 chars rejected", () =>
  pool.query("INSERT INTO admin_audit_log (action, target) VALUES ('website.save', $1)", ["x".repeat(201)]));

// ---- insertAuditEntry / listAuditEntries ----------------------------------
await rejectsDb("insert: unknown action throws before touching DB", () =>
  audit.insertAuditEntry(pool, { userId: admin, action: "website.drop" }));

const v = (c) => c.repeat(64);
await audit.insertAuditEntry(pool, { userId: admin, action: "website.save", target: "content.js", detail: { version: v("a"), previousVersion: v("0"), backup: "content.js.bak-20261216-000001-aaaa" } });
await audit.insertAuditEntry(pool, { userId: other, action: "website.save", target: "content.js", detail: { version: v("b"), previousVersion: v("a"), backup: "content.js.bak-20261216-000002-bbbb" } });
await audit.insertAuditEntry(pool, { userId: admin, action: "website.restore", target: "content.js", detail: { restoredFrom: "content.js.bak-20261216-000002-bbbb", version: v("a"), previousVersion: v("b"), backup: "content.js.bak-20261216-000003-cccc" } });
await audit.insertAuditEntry(pool, { userId: admin, action: "website.upload", target: "/site/uploads/x.webp", detail: { kind: "image", url: "/site/uploads/x.webp" } });
const leadRowId = await audit.insertAuditEntry(pool, { userId: admin, action: "lead.status", target: "lead:5", detail: { leadId: 5, from: "new", to: "won", phone: "0812345678" } });
await audit.insertAuditEntry(pool, { userId: null, action: "leads.purge", detail: { deleted: 2, cutoff: "2024-12-16T00:00:00.000Z" } });

{
  const { rows } = await pool.query("SELECT detail FROM admin_audit_log WHERE id = $1", [leadRowId]);
  assert("insert: PII key dropped before write", !("phone" in rows[0].detail) && rows[0].detail.leadId === 5);
}
{
  const { rows } = await pool.query("SELECT user_id FROM admin_audit_log WHERE action = 'leads.purge'");
  assert("insert: system job row has user_id NULL", rows.length === 1 && rows[0].user_id === null);
}

{
  const { entries, hasMore } = await audit.listAuditEntries(pool, { actions: audit.WEBSITE_AUDIT_ACTIONS, page: 1 });
  assert("list: only website actions", entries.length === 4 && entries.every((e) => e.action.startsWith("website.")));
  assert("list: newest first", entries[0].action === "website.upload" && entries[3].action === "website.save");
  assert("list: joins user email", entries[0].userEmail === "admin@example.test");
  assert("list: hasMore false when all fit", hasMore === false);
  assert("list: createdAt is ISO", !Number.isNaN(Date.parse(entries[0].createdAt)));
}
{
  const p1 = await audit.listAuditEntries(pool, { actions: audit.WEBSITE_AUDIT_ACTIONS, page: 1, pageSize: 3 });
  const p2 = await audit.listAuditEntries(pool, { actions: audit.WEBSITE_AUDIT_ACTIONS, page: 2, pageSize: 3 });
  assert("list: page 1 of 3 has more", p1.entries.length === 3 && p1.hasMore);
  assert("list: page 2 has the rest", p2.entries.length === 1 && !p2.hasMore);
  assert("list: pages don't overlap", !p1.entries.some((e) => e.id === p2.entries[0].id));
}
{
  const { entries } = await audit.listAuditEntries(pool, { actions: ["website.drop", "lead.status"], page: 1 });
  assert("list: unknown action names ignored", entries.length === 1 && entries[0].action === "lead.status");
}

// ---- Who saved each backup ------------------------------------------------
{
  const authors = await audit.findContentAuthors(pool, [v("a"), v("b"), v("c"), "not-a-hash"]);
  assert("authors: version a = latest producer (the restore by admin)", authors.get(v("a"))?.action === "website.restore" && authors.get(v("a"))?.userEmail === "admin@example.test");
  assert("authors: version b = other's save", authors.get(v("b"))?.userEmail === "other@example.test");
  assert("authors: unknown version absent", !authors.has(v("c")) && authors.size === 2);
  assert("authors: empty input -> empty map", (await audit.findContentAuthors(pool, [])).size === 0);
}
{
  const creators = await audit.findBackupCreators(pool, ["content.js.bak-20261216-000002-bbbb", "content.js.bak-20261216-000003-cccc", "nope"]);
  assert("creators: backup bbbb taken by other's save", creators.get("content.js.bak-20261216-000002-bbbb")?.userEmail === "other@example.test");
  assert("creators: backup cccc taken by admin's restore", creators.get("content.js.bak-20261216-000003-cccc")?.action === "website.restore");
  assert("creators: unknown backup absent", !creators.has("nope"));
}

// ---- recordAuditSafely never throws, logs action name only ----------------
{
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args.map(String).join(" "));
  let threw = false;
  try {
    await audit.recordAuditSafely({ query: async () => { throw new Error("connection refused 0812345678"); } }, { userId: admin, action: "lead.delete", detail: { leadId: 1 } });
  } catch {
    threw = true;
  } finally {
    console.error = originalError;
  }
  assert("safe: DB failure swallowed", !threw);
  assert("safe: logs the action name", logged.some((l) => l.includes("lead.delete")));
  assert("safe: never logs the error message", !logged.some((l) => l.includes("0812345678") || l.includes("connection refused")));
}

// ---- ON DELETE SET NULL keeps history -------------------------------------
await pool.query("DELETE FROM users WHERE id = $1", [other]);
{
  const { entries } = await audit.listAuditEntries(pool, { actions: ["website.save"], page: 1 });
  const orphan = entries.find((e) => e.detail.version === v("b"));
  assert("users delete: history kept with user_id null", orphan && orphan.userId === null && orphan.userEmail === null);
}

await pool.query("DROP TABLE IF EXISTS admin_audit_log; DROP TABLE IF EXISTS users;");
await pool.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
