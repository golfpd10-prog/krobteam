// HTTP-level tests for POST /api/public/leads + proxy.ts, against a LOCAL
// dev server pointed at a throwaway database -- never production:
//
//   # terminal 1 (RESEND_API_KEY blank => no email can be sent)
//   DB_NAME=n8n_leads_test DB_HOST=127.0.0.1 RESEND_API_KEY= npx next dev -p 3002
//   # terminal 2 (leads table must exist in that DB: apply the migration)
//   LEADS_BASE_URL=http://127.0.0.1:3002 DB_NAME=n8n_leads_test DB_HOST=127.0.0.1 \
//     DB_USER=... DB_PASSWORD=... node scripts/tests/leads-http-tests.mjs
//
// Refuses to run unless DB_NAME ends in "_test" and the base URL is
// localhost. Each case sends its own X-Forwarded-For so rate-limit buckets
// don't bleed between cases (no Caddy in front of a dev server).
import pg from "pg";

const base = process.env.LEADS_BASE_URL || "http://127.0.0.1:3002";
const dbName = process.env.DB_NAME || "";
if (!dbName.endsWith("_test") || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error("Refusing to run: needs a *_test DB_NAME and a localhost LEADS_BASE_URL");
  process.exit(2);
}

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
  cond ? pass++ : fail++;
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}${cond || !detail ? "" : ` -- ${detail}`}`);
}

let ipCounter = 0;
const freshIp = () => `203.0.113.${++ipCounter}`;
const rowCount = async () => (await pool.query("SELECT count(*)::int AS n FROM leads")).rows[0].n;

const valid = {
  name: "ทดสอบ HTTP",
  phone: "0812345678",
  business: "ร้านทดสอบ",
  services: ["วางแผนและอบรม", "บริการปลอม"],
  brief: "ทดสอบ",
  consent: true,
  website: "",
  utm_source: "test",
  landing_page: "https://krobteam.com/?utm_source=test",
};

async function post(body, { ip = freshIp(), origin = "https://krobteam.com", contentType = "application/json", raw } = {}) {
  const headers = { "X-Forwarded-For": ip };
  if (origin) headers.Origin = origin;
  if (contentType) headers["Content-Type"] = contentType;
  const response = await fetch(`${base}/api/public/leads`, {
    method: "POST",
    headers,
    body: raw ?? JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: response.status, json, headers: response.headers };
}

await pool.query("DELETE FROM leads");

{
  const before = await rowCount();
  const r = await post(valid);
  assert("valid submission -> 201 {ok:true}", r.status === 201 && r.json?.ok === true, JSON.stringify(r));
  assert("valid submission -> 1 row", (await rowCount()) === before + 1);
  const { rows } = await pool.query("SELECT services, utm_source, consent_given FROM leads ORDER BY id DESC LIMIT 1");
  assert("unknown service dropped server-side, known kept", JSON.stringify(rows[0].services) === '["วางแผนและอบรม"]', JSON.stringify(rows[0].services));
  assert("utm + consent stored", rows[0].utm_source === "test" && rows[0].consent_given === true);
  assert("response has no lead id", r.json && !("id" in r.json));
}
{
  const before = await rowCount();
  const r = await post({ ...valid, website: "http://bot.example" });
  assert("honeypot -> same 201 as success", r.status === 201 && r.json?.ok === true);
  assert("honeypot -> no row", (await rowCount()) === before);
}
for (const [name, patch, field] of [
  ["no consent", { consent: false }, "consent"],
  ["bad phone", { phone: "123" }, "phone"],
  ["missing name", { name: "" }, "name"],
  ["brief too long", { brief: "x".repeat(1201) }, "brief"],
]) {
  const before = await rowCount();
  const r = await post({ ...valid, ...patch });
  assert(`${name} -> 400 field=${field}`, r.status === 400 && r.json?.field === field, JSON.stringify(r.json));
  assert(`${name} -> no row`, (await rowCount()) === before);
}
{
  const r = await post(null, { raw: "{not json" });
  assert("invalid JSON -> 400", r.status === 400);
  const r2 = await post(valid, { contentType: "text/plain" });
  assert("non-JSON content type -> 400", r2.status === 400);
  const r3 = await post(null, { raw: JSON.stringify({ ...valid, brief: "x".repeat(17000) }) });
  assert("body over 16 KB -> 413", r3.status === 413, String(r3.status));
  const r4 = await post(valid, { origin: "https://evil.example" });
  assert("foreign Origin -> 403", r4.status === 403);
  const before = await rowCount();
  const r5 = await post(valid, { origin: null });
  assert("no Origin header (non-browser) -> still accepted", r5.status === 201);
  assert("no Origin -> row added", (await rowCount()) === before + 1);
}
{
  const ip = freshIp();
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    statuses.push((await post({ ...valid, consent: false }, { ip })).status);
  }
  assert("rate limit: 5 requests pass through, 6th -> 429", statuses.slice(0, 5).every((s) => s === 400) && statuses[5] === 429, statuses.join(","));
  const r = await post(valid, { ip });
  assert("rate limit: still 429 for a valid body from same IP", r.status === 429 && Number(r.headers.get("retry-after")) > 0);
  const other = await post(valid);
  assert("rate limit: another IP unaffected", other.status === 201);
}
{
  const get = await fetch(`${base}/api/public/leads`);
  assert("GET /api/public/leads -> 401 (proxy only opens POST)", get.status === 401, String(get.status));
  const put = await fetch(`${base}/api/public/leads`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert("PUT /api/public/leads -> 401", put.status === 401, String(put.status));
  const sibling = await fetch(`${base}/api/public/other`, { method: "POST" });
  assert("POST /api/public/other -> 401 (no prefix opened)", sibling.status === 401, String(sibling.status));
  for (const path of ["/api/dashboard/leads", "/api/dashboard/leads/count"]) {
    const r = await fetch(`${base}${path}`);
    assert(`GET ${path} without session -> 401`, r.status === 401, String(r.status));
  }
  const del = await fetch(`${base}/api/dashboard/leads/1`, { method: "DELETE" });
  assert("DELETE /api/dashboard/leads/1 without session -> 401", del.status === 401, String(del.status));
  const page = await fetch(`${base}/dashboard/leads`, { redirect: "manual" });
  assert("/dashboard/leads without session -> redirect to /login", page.status === 307 && (page.headers.get("location") || "").includes("/login"), String(page.status));
}

await pool.query("DELETE FROM leads");
await pool.end();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
