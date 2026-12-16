// HTTP-level tests for the 2026-12-16 admin hardening work, against a LOCAL
// dev server pointed at a throwaway database -- never production:
//   audit log (website save/restore/upload, lead status/notes/delete,
//   history + backups "who saved"), new-IP login alert, leads purge cron
//   route, and proxy gating of the new routes.
//
//   # DB: schema-only copy + migrations 20261215_create_leads,
//   # 20261216_create_admin_audit_log, 20261216_create_admin_login_ips,
//   # and one admin user (ADMIN_EMAIL / password in ADMIN_PASSWORD_FILE).
//   # Server (RESEND_API_KEY blank => no email can be sent):
//   DB_NAME=n8n_ui_test DB_HOST=127.0.0.1 RESEND_API_KEY= ALERT_EMAIL_TO=alerts@example.test \
//     CRON_SECRET=... LOGIN_IP_HASH_SECRET=... WEBSITE_SITE_DIR=<scratch> WEBSITE_BACKUPS_DIR=<scratch> \
//     npx next dev -p 3002 > dev.log
//   # Tests:
//   BASE_URL=http://127.0.0.1:3002 DB_NAME=n8n_ui_test CRON_SECRET=... DEV_LOG=dev.log \
//     ADMIN_EMAIL=... ADMIN_PASSWORD_FILE=... node scripts/tests/admin-security-http-tests.mjs
//
// Refuses to run unless DB_NAME ends in "_test" and BASE_URL is localhost.
import { readFile } from "node:fs/promises";
import pg from "pg";

const base = process.env.BASE_URL || "http://127.0.0.1:3002";
const dbName = process.env.DB_NAME || "";
if (!dbName.endsWith("_test") || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error("Refusing to run: needs a *_test DB_NAME and a localhost BASE_URL");
  process.exit(2);
}

const pool = new pg.Pool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "n8n",
  password: process.env.DB_PASSWORD || "",
  database: dbName,
});
const cronSecret = process.env.CRON_SECRET || "";
const adminEmail = process.env.ADMIN_EMAIL || "admin@example.test";
const adminPassword = (await readFile(process.env.ADMIN_PASSWORD_FILE, "utf8")).trim();
const devLogPath = process.env.DEV_LOG;

let pass = 0;
let fail = 0;
function assert(name, cond, detail = "") {
  if (cond) pass++;
  else fail++;
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}${cond || !detail ? "" : ` -- ${detail}`}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const devLog = async () => (devLogPath ? await readFile(devLogPath, "utf8") : "");
const auditRows = async (action) =>
  (await pool.query("SELECT user_id, action, target, detail FROM admin_audit_log WHERE action = $1 ORDER BY id", [action])).rows;

await pool.query("TRUNCATE admin_audit_log, admin_login_ips, leads RESTART IDENTITY");
await pool.query("DELETE FROM user_sessions");

// ---- Gating without a session ----------------------------------------------
for (const [method, p] of [
  ["GET", "/api/dashboard/website/history"],
  ["GET", "/api/dashboard/website/backups"],
  ["PATCH", "/api/dashboard/leads/1"],
]) {
  const r = await fetch(base + p, { method, redirect: "manual" });
  assert(`no session: ${method} ${p} -> 401`, r.status === 401, String(r.status));
}
{
  const r = await fetch(base + "/dashboard/leads", { redirect: "manual" });
  assert("no session: /dashboard/leads redirects to login", r.status === 307 && (r.headers.get("location") || "").includes("/login"));
}

// ---- Purge cron route --------------------------------------------------------
{
  const r1 = await fetch(base + "/api/system/leads/purge-expired", { method: "POST" });
  assert("purge: no secret -> 401 (route reached, not proxy-blocked)", r1.status === 401 && (await r1.json()).error === "Unauthorized");
  const r2 = await fetch(base + "/api/system/leads/purge-expired", { method: "POST", headers: { "X-Cron-Secret": "wrong" } });
  assert("purge: wrong secret -> 401", r2.status === 401);

  const ins = (updatedSql, status) =>
    pool.query(
      `INSERT INTO leads (name, phone, consent_given, consent_at, status, updated_at)
       VALUES ('ลูกค้าเก่า', '0899999999', TRUE, now(), $1, ${updatedSql}) RETURNING id`,
      [status],
    );
  await ins("now() - interval '2 years 1 day'", "lost");
  await ins("now() - interval '3 years'", "won");
  await ins("now() - interval '1 year'", "new");

  const r3 = await fetch(base + "/api/system/leads/purge-expired", { method: "POST", headers: { "X-Cron-Secret": cronSecret } });
  const body = await r3.json();
  assert("purge: right secret -> 200 deleted 1", r3.status === 200 && body.deleted === 1, JSON.stringify(body));
  const left = (await pool.query("SELECT status FROM leads ORDER BY status")).rows.map((r) => r.status);
  assert("purge: won + fresh kept", JSON.stringify(left) === '["new","won"]', JSON.stringify(left));
  const rows = await auditRows("leads.purge");
  assert("purge: audit row with count, system user", rows.length === 1 && rows[0].user_id === null && rows[0].detail.deleted === 1 && typeof rows[0].detail.cutoff === "string");
  assert("purge: audit has no PII", !/ลูกค้าเก่า|0899999999/.test(JSON.stringify(rows)));
  const r4 = await fetch(base + "/api/system/leads/purge-expired", { method: "POST", headers: { "X-Cron-Secret": cronSecret } });
  assert("purge: second run deletes 0, still audited", (await r4.json()).deleted === 0 && (await auditRows("leads.purge")).length === 2);
}

// ---- Login + new-IP alert ----------------------------------------------------
async function login(ip) {
  const r = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip, "User-Agent": "admin-security-http-tests" },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  const cookie = (r.headers.get("set-cookie") || "").split(";")[0];
  return { status: r.status, cookie };
}
const countAlertLines = async () => ((await devLog()).match(/\[auth\/login\] new-IP alert (sent|failed) for user/g) || []).length;

const alertsBefore = await countAlertLines();
const first = await login("198.51.100.10");
assert("login: admin ok", first.status === 200 && first.cookie.startsWith("krobteam_session="));
await sleep(1500);
{
  const { rows } = await pool.query("SELECT ip_hash FROM admin_login_ips");
  assert("new IP: one hash row stored", rows.length === 1 && /^[0-9a-f]{64}$/.test(rows[0].ip_hash));
  assert("new IP: raw IP not stored", !rows[0].ip_hash.includes("198"));
}
assert("new IP: alert attempted (fails only because RESEND_API_KEY is blank)", (await countAlertLines()) === alertsBefore + 1);
await login("198.51.100.10");
await sleep(1500);
assert("same IP again: no new alert", (await countAlertLines()) === alertsBefore + 1);
const session = (await login("192.0.2.55")).cookie;
await sleep(1500);
assert("different IP: alert attempted again", (await countAlertLines()) === alertsBefore + 2);
assert("new IP: 2 hashes stored", (await pool.query("SELECT count(*)::int AS n FROM admin_login_ips")).rows[0].n === 2);
{
  const log = await devLog();
  assert("dev log: no raw login IP", !log.includes("198.51.100.10") && !log.includes("192.0.2.55"));
  assert("dev log: no admin email or alert recipient", !log.includes(adminEmail) && !log.includes("alerts@example.test"));
}
{
  const r = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.99" },
    body: JSON.stringify({ email: adminEmail, password: "wrong-password" }),
  });
  await sleep(800);
  assert("failed login: 401 and no IP recorded", r.status === 401 && (await pool.query("SELECT count(*)::int AS n FROM admin_login_ips")).rows[0].n === 2);
}

const auth = { Cookie: session, "X-Forwarded-For": "192.0.2.55" };

// ---- Website save / backups / restore / upload / history -------------------
{
  const g = await fetch(base + "/api/dashboard/website", { headers: auth });
  const content = await g.json();
  assert("website: GET ok", g.status === 200 && typeof content.version === "string");

  const studio1 = { ...content.studio, texts: { ...(content.studio.texts || {}), "form.submit": "ส่งข้อมูล ทดสอบ 1" } };
  const s1 = await fetch(base + "/api/dashboard/website", {
    method: "PUT",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ featuredPortfolioBrands: content.featuredPortfolioBrands, studio: studio1, version: content.version }),
  });
  const s1Body = await s1.json();
  assert("website: save 1 ok", s1.status === 200, JSON.stringify(s1Body).slice(0, 200));

  const studio2 = { ...studio1, texts: { ...studio1.texts, "form.submit": "ส่งข้อมูล ทดสอบ 2" } };
  const s2 = await fetch(base + "/api/dashboard/website", {
    method: "PUT",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ featuredPortfolioBrands: content.featuredPortfolioBrands, studio: studio2, version: s1Body.version }),
  });
  assert("website: save 2 ok", s2.status === 200);

  const saves = await auditRows("website.save");
  assert("audit: 2 website.save rows by admin", saves.length === 2 && saves.every((r) => Number(r.user_id) === 1));
  assert("audit: save 1 version/previousVersion chain", saves[0].detail.previousVersion === content.version && saves[0].detail.version === s1Body.version && saves[1].detail.previousVersion === s1Body.version);
  assert("audit: save rows carry backup filename", saves.every((r) => /^content\.js\.bak-/.test(r.detail.backup)));

  const b = await fetch(base + "/api/dashboard/website/backups", { headers: auth });
  const { backups } = await b.json();
  const byName = Object.fromEntries(backups.map((x) => [x.filename, x]));
  const bk1 = byName[saves[0].detail.backup];
  const bk2 = byName[saves[1].detail.backup];
  assert("backups: pre-audit content -> savedBy null", bk1 && bk1.savedBy === null);
  assert("backups: snapshot 1 replacedBy admin's save", bk1?.replacedBy?.userEmail === adminEmail && bk1.replacedBy.action === "website.save");
  assert("backups: snapshot 2 content savedBy admin (save 1)", bk2?.savedBy?.userEmail === adminEmail && bk2.savedBy.action === "website.save");

  const rs = await fetch(base + "/api/dashboard/website/restore", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ filename: saves[0].detail.backup }),
  });
  assert("website: restore ok", rs.status === 200);
  const restores = await auditRows("website.restore");
  assert("audit: restore row with restoredFrom + version", restores.length === 1 && restores[0].detail.restoredFrom === saves[0].detail.backup && restores[0].detail.version === content.version);

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const fd = new FormData();
  fd.append("kind", "image");
  fd.append("file", new Blob([png], { type: "image/png" }), "pixel.png");
  const up = await fetch(base + "/api/dashboard/website/upload", { method: "POST", headers: auth, body: fd });
  const upBody = await up.json();
  const uploads = await auditRows("website.upload");
  assert("website: upload audited with kind + url", up.status === 200 && uploads.length === 1 && uploads[0].detail.kind === "image" && uploads[0].detail.url === upBody.url, `${up.status} ${JSON.stringify(upBody).slice(0, 120)}`);

  const h = await fetch(base + "/api/dashboard/website/history", { headers: auth });
  const hist = await h.json();
  assert("history: 4 website entries, newest first", h.status === 200 && hist.entries.length === 4 && hist.entries[0].action === "website.upload" && hist.entries[3].action === "website.save");
  assert("history: excludes non-website actions", hist.entries.every((e) => e.action.startsWith("website.")));
  assert("history: carries admin email", hist.entries.every((e) => e.userEmail === adminEmail));
  assert("history: bad page -> 400", (await fetch(base + "/api/dashboard/website/history?page=0", { headers: auth })).status === 400);
}

// ---- Leads status / notes / delete ------------------------------------------
{
  const { rows: [lead] } = await pool.query(
    `INSERT INTO leads (name, phone, brief, consent_given, consent_at) VALUES ('คุณทดสอบ ลับ', '0811112222', 'โจทย์ลับ', TRUE, now()) RETURNING id`,
  );
  const id = Number(lead.id);
  const p1 = await fetch(`${base}/api/dashboard/leads/${id}`, {
    method: "PATCH",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "contacted" }),
  });
  assert("lead: status patch ok", p1.status === 200);
  const p2 = await fetch(`${base}/api/dashboard/leads/${id}`, {
    method: "PATCH",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ notes: "โทรแล้ว เบอร์ 0811112222" }),
  });
  assert("lead: notes patch ok", p2.status === 200);
  const d = await fetch(`${base}/api/dashboard/leads/${id}`, { method: "DELETE", headers: auth });
  assert("lead: delete ok", d.status === 200);
  const nf = await fetch(`${base}/api/dashboard/leads/${id}`, { method: "DELETE", headers: auth });
  assert("lead: delete missing -> 404, not audited", nf.status === 404);

  const st = await auditRows("lead.status");
  const nt = await auditRows("lead.notes");
  const dl = await auditRows("lead.delete");
  assert("audit: lead.status from new to contacted", st.length === 1 && st[0].detail.leadId === id && st[0].detail.from === "new" && st[0].detail.to === "contacted" && st[0].target === `lead:${id}`);
  assert("audit: lead.notes length only", nt.length === 1 && nt[0].detail.length === "โทรแล้ว เบอร์ 0811112222".length && Object.keys(nt[0].detail).sort().join() === "leadId,length");
  assert("audit: lead.delete id only", dl.length === 1 && JSON.stringify(dl[0].detail) === JSON.stringify({ leadId: id }));
  const all = JSON.stringify((await pool.query("SELECT target, detail FROM admin_audit_log")).rows);
  assert("audit: no lead name/phone/brief/notes anywhere", !/คุณทดสอบ|0811112222|โจทย์ลับ|โทรแล้ว/.test(all));
}

await pool.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
