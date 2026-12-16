// Tests for the agency-site leads feature: the REAL src/lib/leads.ts and
// src/lib/lead-notification.ts under plain Node, plus the real migration
// (database/migrations/20261215_create_leads.sql) applied to a throwaway
// database.
//
//   DB_NAME=n8n_leads_test DB_HOST=127.0.0.1 DB_USER=... DB_PASSWORD=... \
//     node --experimental-strip-types scripts/tests/leads-tests.mjs
//
// Refuses to run unless DB_NAME ends in "_test" -- it drops and recreates
// the leads table. Every outbound network call is blocked. content.js is
// only ever READ (for the live-allowlist check).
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
const leads = await import(path.join(root, "src/lib/leads.ts"));
const notify = await import(path.join(root, "src/lib/lead-notification.ts"));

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

// ---- Service allowlist -----------------------------------------------------
const DEFAULTS = [...leads.DEFAULT_SERVICE_GROUP_LABELS, leads.DEFAULT_UNDECIDED_CHOICE];
assert("allowlist: empty studio = 4 defaults + undecided", JSON.stringify(leads.getServiceAllowlist({})) === JSON.stringify(DEFAULTS));
assert("allowlist: serviceGroups [] = defaults", JSON.stringify(leads.getServiceAllowlist({ serviceGroups: [] })) === JSON.stringify(DEFAULTS));
assert(
  "allowlist: custom groups replace defaults",
  JSON.stringify(leads.getServiceAllowlist({ serviceGroups: [{ label: " ทำเว็บ " }, { label: "ยิงแอด", keywords: "ads" }] })) ===
    JSON.stringify(["ทำเว็บ", "ยิงแอด", leads.DEFAULT_UNDECIDED_CHOICE]),
);
assert(
  "allowlist: blank/non-string labels skipped (all blank = defaults)",
  JSON.stringify(leads.getServiceAllowlist({ serviceGroups: [{ label: "  " }, { label: 5 }, null] })) === JSON.stringify(DEFAULTS),
);
assert(
  "allowlist: texts form.undecided overrides the undecided choice",
  leads.getServiceAllowlist({ texts: { "form.undecided": " ขอคุยก่อน " } }).at(-1) === "ขอคุยก่อน",
);
assert(
  "allowlist: blank form.undecided falls back to default",
  leads.getServiceAllowlist({ texts: { "form.undecided": "  " } }).at(-1) === leads.DEFAULT_UNDECIDED_CHOICE,
);
{
  const source = await readFile(process.env.WEBSITE_TEST_SOURCE || "/var/www/krobteam/site/content.js", "utf8");
  const studio = JSON.parse(source.slice(source.indexOf("const studio = ") + 15).replace(/;\s*$/, ""));
  const list = leads.getServiceAllowlist(studio);
  assert("allowlist: live content.js parses to a non-empty list", list.length >= 2, JSON.stringify(list));
  console.log(`      (live allowlist: ${JSON.stringify(list)})`);
}

// ---- Submission validation ------------------------------------------------
const ALLOW = DEFAULTS;
const valid = {
  name: "  สมชาย ใจดี ",
  phone: "081-234-5678",
  business: "ร้านกาแฟ",
  services: ["วางแผนและอบรม"],
  brief: "อยากเพิ่มยอดขาย",
  consent: true,
  website: "",
  utm_source: "facebook",
  utm_medium: "cpc",
  utm_campaign: "dec",
  referrer: "https://www.google.com/",
  landing_page: "https://krobteam.com/?utm_source=facebook",
};
const check = (patch) => leads.validateLeadSubmission({ ...valid, ...patch }, ALLOW);
const rejects = (name, patch, field) => {
  const result = check(patch);
  assert(`rejects: ${name}`, !result.ok && result.field === field, JSON.stringify(result));
};

{
  const result = check({});
  assert("accepts: full valid submission", result.ok && !result.honeypot, JSON.stringify(result));
  assert("trims name", result.lead?.name === "สมชาย ใจดี");
  assert("keeps attribution", result.lead?.utmSource === "facebook" && result.lead?.referrer === "https://www.google.com/");
}
{
  const result = leads.validateLeadSubmission({ name: "ก", phone: "0812345678", consent: true }, ALLOW);
  assert("accepts: minimal submission (name, phone, consent)", result.ok && !result.honeypot && result.lead.businessType === null && result.lead.services.length === 0 && result.lead.brief === null);
}
rejects("missing name", { name: undefined }, "name");
rejects("blank name", { name: "   " }, "name");
rejects("name 121 chars", { name: "ก".repeat(121) }, "name");
rejects("name not string", { name: 42 }, "name");
rejects("phone missing", { phone: undefined }, "phone");
rejects("phone 8 digits", { phone: "0812-3456" }, "phone");
rejects("phone 16 digits", { phone: "1".repeat(16) }, "phone");
rejects("phone letters", { phone: "08123456ab" }, "phone");
rejects("phone html", { phone: "<b>0812345678</b>" }, "phone");
rejects("phone 33 chars", { phone: "0812345678" + " ".repeat(23) + "9" }, "phone");
assert("accepts: phone +66 (81) 234 5678", check({ phone: "+66 (81) 234 5678" }).ok);
rejects("business not string", { business: ["x"] }, "business");
rejects("business 121 chars", { business: "x".repeat(121) }, "business");
rejects("brief 1201 chars", { brief: "x".repeat(1201) }, "brief");
assert("accepts: brief 1200 chars", check({ brief: "x".repeat(1200) }).ok);
rejects("consent false", { consent: false }, "consent");
rejects("consent string 'true'", { consent: "true" }, "consent");
rejects("consent missing", { consent: undefined }, "consent");
rejects("services not array", { services: "วางแผนและอบรม" }, "services");
{
  const result = check({ services: ["วางแผนและอบรม", "บริการปลอม", " วางแผนและอบรม ", 5, "<script>alert(1)</script>", leads.DEFAULT_UNDECIDED_CHOICE] });
  assert(
    "services: outside-allowlist/non-string dropped, trimmed, deduped (no 400)",
    result.ok && JSON.stringify(result.lead.services) === JSON.stringify(["วางแผนและอบรม", leads.DEFAULT_UNDECIDED_CHOICE]),
    JSON.stringify(result),
  );
}
{
  const result = check({ services: ["บริการปลอม"] });
  assert("services: all unknown -> saved with empty list", result.ok && result.lead.services.length === 0);
}
{
  const result = check({ website: "http://spam.example" });
  assert("honeypot filled -> ok, flagged honeypot, no lead", result.ok && result.honeypot === true && !("lead" in result));
}
{
  const result = check({ website: 1 });
  assert("honeypot non-string -> honeypot", result.ok && result.honeypot === true);
}
{
  const result = check({ website: "   " });
  assert("honeypot whitespace only -> not honeypot", result.ok && result.honeypot === false);
}
{
  const result = check({
    utm_source: "x".repeat(101),
    utm_medium: 5,
    referrer: "javascript:alert(1)",
    landing_page: "/relative/path",
  });
  assert(
    "attribution: too long / wrong type / non-http URL -> null, lead still accepted",
    result.ok && result.lead.utmSource === null && result.lead.utmMedium === null && result.lead.referrer === null && result.lead.landingPage === null,
    JSON.stringify(result),
  );
}
{
  const result = check({ referrer: "https://x.example/" + "a".repeat(500) });
  assert("attribution: referrer over 500 chars -> null", result.ok && result.lead.referrer === null);
}
for (const bad of [null, "x", [], 5]) {
  const result = leads.validateLeadSubmission(bad, ALLOW);
  assert(`rejects: body ${JSON.stringify(bad)}`, !result.ok && result.field === "body");
}

// ---- Admin update validation / ids ----------------------------------------
assert("update: status ok", leads.validateLeadUpdate({ status: "won" }).ok);
assert("update: unknown status rejected", !leads.validateLeadUpdate({ status: "spam" }).ok);
assert("update: notes 5001 rejected", !leads.validateLeadUpdate({ notes: "x".repeat(5001) }).ok);
assert("update: notes number rejected", !leads.validateLeadUpdate({ notes: 5 }).ok);
assert("update: empty body rejected", !leads.validateLeadUpdate({}).ok);
{
  const result = leads.validateLeadUpdate({ notes: "   " });
  assert("update: blank notes -> null", result.ok && result.update.notes === null);
}
for (const [value, expected] of [["1", 1], ["42", 42], ["0", null], ["-1", null], ["01", null], ["1e3", null], ["abc", null], ["1.5", null], ["99999999999999999", null]]) {
  assert(`parseLeadId(${JSON.stringify(value)}) = ${expected}`, leads.parseLeadId(value) === expected);
}

// ---- Notification ----------------------------------------------------------
{
  const r1 = notify.leadNotificationRecipients("ops@example.com");
  assert("recipients: ALERT_EMAIL_TO set -> to it, cc contact@", r1.to === "ops@example.com" && JSON.stringify(r1.cc) === '["contact@krobteam.com"]');
  const r2 = notify.leadNotificationRecipients(undefined);
  assert("recipients: ALERT_EMAIL_TO unset -> to contact@, no cc", r2.to === "contact@krobteam.com" && r2.cc.length === 0);
  const r3 = notify.leadNotificationRecipients(" Contact@KrobTeam.com ");
  assert("recipients: ALERT_EMAIL_TO is contact@ -> no duplicate cc", r3.cc.length === 0);
}
{
  const lead = check({ name: '<img src=x onerror="alert(1)">\r\nBcc: x@evil.example' }).lead;
  const email = notify.buildLeadNotificationEmail(lead);
  assert("email: no phone number", !email.html.includes("081-234-5678") && !email.html.includes(lead.phone));
  assert("email: no brief", !email.html.includes(lead.brief));
  assert("email: name HTML-escaped", !email.html.includes("<img") && email.html.includes("&lt;img"));
  assert("email: subject has no CR/LF", !/[\r\n]/.test(email.subject));
  assert("email: links to /dashboard/leads", email.html.includes("https://krobteam.com/dashboard/leads"));
  assert("email: shows UTM source", email.html.includes("source=facebook"));
}
{
  const lead = check({ utm_source: "", utm_medium: "", utm_campaign: "", referrer: "" }).lead;
  assert("source text: no utm/referrer -> direct", notify.leadSourceText(lead) === "เข้าเว็บโดยตรง");
}

// ---- Migration + queries against the test DB -------------------------------
const migration = await readFile(path.join(root, "database/migrations/20261215_create_leads.sql"), "utf8");
await pool.query("DROP TABLE IF EXISTS leads;");
await pool.query(migration);
await pool.query(migration); // IF NOT EXISTS: re-running must be harmless
assert("migration applies (and re-applies) cleanly", true);

const insertDirect = (sql, params) => pool.query(sql, params).then(() => true, () => false);
assert(
  "DB CHECK: consent_given = false rejected",
  !(await insertDirect(`INSERT INTO leads (name, phone, consent_given, consent_at) VALUES ('a', '0812345678', FALSE, now())`)),
);
assert(
  "DB CHECK: unknown status rejected",
  !(await insertDirect(`INSERT INTO leads (name, phone, consent_given, consent_at, status) VALUES ('a', '0812345678', TRUE, now(), 'spam')`)),
);
assert(
  "DB CHECK: phone shorter than 9 chars rejected",
  !(await insertDirect(`INSERT INTO leads (name, phone, consent_given, consent_at) VALUES ('a', '12345', TRUE, now())`)),
);

const ids = [];
for (let i = 0; i < 3; i++) {
  ids.push(await leads.insertLead(pool, { ...check({ name: `ลูกค้า ${i}` }).lead }));
  await new Promise((resolve) => setTimeout(resolve, 5));
}
assert("insertLead returns increasing ids", ids[0] < ids[1] && ids[1] < ids[2]);
{
  const { rows } = await pool.query(`SELECT consent_given, consent_at, status, created_at FROM leads WHERE id = $1`, [ids[0]]);
  const row = rows[0];
  assert("inserted: consent_given true, status new", row.consent_given === true && row.status === "new");
  assert("inserted: consent_at is server time (within 60s)", Math.abs(Date.now() - new Date(row.consent_at).getTime()) < 60_000);
}
{
  const list = await leads.listLeads(pool, { status: null, page: 1 });
  assert("list: newest first", list.leads.map((l) => l.id).join() === [...ids].reverse().join(), JSON.stringify(list.leads.map((l) => l.id)));
  assert("list: total 3", list.total === 3);
  assert("list: services array round-trips", JSON.stringify(list.leads[0].services) === '["วางแผนและอบรม"]');
}
assert("countNewLeads = 3", (await leads.countNewLeads(pool)) === 3);
{
  const before = (await leads.listLeads(pool, { status: null, page: 1 })).leads.find((l) => l.id === ids[1]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const updated = await leads.updateLead(pool, ids[1], { status: "contacted", notes: "โทรแล้ว" });
  assert("update: status + notes saved", updated?.status === "contacted" && updated?.notes === "โทรแล้ว");
  assert("update: updated_at moved forward", new Date(updated.updatedAt) > new Date(before.updatedAt));
  const notesOnly = await leads.updateLead(pool, ids[1], { notes: null });
  assert("update: notes-only keeps status", notesOnly?.status === "contacted" && notesOnly?.notes === null);
  assert("update: missing id -> null", (await leads.updateLead(pool, 999999, { status: "won" })) === null);
}
{
  const counts = await leads.countLeadsByStatus(pool);
  assert("counts by status", counts.new === 2 && counts.contacted === 1 && counts.won === 0 && counts.lost === 0, JSON.stringify(counts));
  const filtered = await leads.listLeads(pool, { status: "contacted", page: 1 });
  assert("list: status filter", filtered.total === 1 && filtered.leads[0].id === ids[1]);
  const page2 = await leads.listLeads(pool, { status: null, page: 2 });
  assert("list: page 2 empty with 3 rows", page2.leads.length === 0 && page2.total === 3);
  const badPage = await leads.listLeads(pool, { status: null, page: -5 });
  assert("list: invalid page -> page 1", badPage.page === 1 && badPage.leads.length === 3);
}
{
  await pool.query(`INSERT INTO leads (name, phone, consent_given, consent_at) SELECT 'bulk ' || g, '0812345678', TRUE, now() FROM generate_series(1, 55) g`);
  const p1 = await leads.listLeads(pool, { status: null, page: 1 });
  const p2 = await leads.listLeads(pool, { status: null, page: 2 });
  assert("pagination: 50 + 8 rows", p1.leads.length === 50 && p2.leads.length === 8 && p1.total === 58);
}
assert("delete: existing -> true", (await leads.deleteLead(pool, ids[0])) === true);
assert("delete: again -> false", (await leads.deleteLead(pool, ids[0])) === false);
{
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM leads WHERE id = $1`, [ids[0]]);
  assert("delete: row really gone", rows[0].n === 0);
}

// ---- Retention purge (2 years from updated_at, 'won' kept) ----------------
{
  await pool.query("TRUNCATE leads");
  const mk = async (updatedAt, status = "new") => {
    const { rows } = await pool.query(
      `INSERT INTO leads (name, phone, consent_given, consent_at, status, created_at, updated_at)
       VALUES ('purge test', '0812345678', TRUE, $1, $2, $1, $1) RETURNING id`,
      [updatedAt, status],
    );
    return Number(rows[0].id);
  };
  const asOf = new Date("2026-12-16T00:00:00Z");
  const old = await mk("2024-12-15T23:59:59Z");          // 2y + 1s -> purge
  const oldLost = await mk("2023-01-01T00:00:00Z", "lost"); // purge
  const oldWon = await mk("2020-01-01T00:00:00Z", "won");   // customer -> keep
  const edge = await mk("2024-12-16T00:00:00Z");          // exactly 2y -> keep
  const fresh = await mk("2026-12-01T00:00:00Z");         // keep
  const result = await leads.purgeExpiredLeads(pool, asOf);
  assert("purge: deletes only expired non-won", result.deleted === 2, JSON.stringify(result));
  assert("purge: cutoff = asOf - 2 years", result.cutoff === "2024-12-16T00:00:00.000Z", result.cutoff);
  const { rows } = await pool.query("SELECT id FROM leads ORDER BY id");
  const left = rows.map((r) => Number(r.id));
  assert("purge: expired rows gone", !left.includes(old) && !left.includes(oldLost));
  assert("purge: won, boundary and fresh rows kept", [oldWon, edge, fresh].every((id) => left.includes(id)));
  assert("purge: second run deletes nothing", (await leads.purgeExpiredLeads(pool, asOf)).deleted === 0);
  // Default = DB now(): today is past 2024-12-16 00:00 + 2y, so the
  // boundary row now expires too; won and fresh rows still stay.
  await pool.query("UPDATE leads SET updated_at = now() - interval '2 years' + interval '1 hour' WHERE id = $1", [edge]);
  const live = await leads.purgeExpiredLeads(pool);
  const { rows: after } = await pool.query("SELECT id FROM leads");
  assert("purge: default uses DB now()", live.deleted === 0 && after.length === 3 && Math.abs(Date.parse(live.cutoff) - (Date.now() - 2 * 365.25 * 864e5)) < 3 * 864e5, JSON.stringify(live));
}

await pool.query("DROP TABLE IF EXISTS leads;");
await pool.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
