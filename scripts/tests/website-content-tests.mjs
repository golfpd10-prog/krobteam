// Tests for src/lib/website-content.ts validation + round-trip of the
// optional fields added 2026-12-11 (docs/website-editable-fields.json).
//
// No test runner exists in this repo (see round1-publish-seam-test.js), so
// this runs the REAL TypeScript module under plain Node:
//
//   node --experimental-strip-types scripts/tests/website-content-tests.mjs
//
// Never touches the live site: WEBSITE_SITE_DIR / WEBSITE_BACKUPS_DIR are
// pointed at a fresh temp dir before the module is imported, and the real
// content.js is only ever *read* (copied into that temp dir) -- pass
// WEBSITE_TEST_SOURCE=<path> to use a different source file.
import { register } from "node:module";
import { copyFile, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

// The source uses extensionless relative imports (Next bundler style);
// plain Node ESM needs the ".ts" spelled out. Only rewrites relative
// specifiers that fail to resolve as-is.
register(
  "data:text/javascript," +
    encodeURIComponent(`
      export async function resolve(specifier, context, next) {
        try {
          return await next(specifier, context);
        } catch (error) {
          if (specifier.startsWith(".") && !/\\.[cm]?[jt]s$|\\.json$/.test(specifier)) {
            return next(specifier + ".ts", context);
          }
          throw error;
        }
      }
    `),
);

const SOURCE =
  process.env.WEBSITE_TEST_SOURCE || "/var/www/krobteam/site/content.js";
const scratch = await mkdtemp(path.join(tmpdir(), "website-content-test-"));
const siteDir = path.join(scratch, "site");
const backupsDir = path.join(scratch, "backups");
await (await import("node:fs/promises")).mkdir(siteDir, { recursive: true });
await copyFile(SOURCE, path.join(siteDir, "content.js"));
process.env.WEBSITE_SITE_DIR = siteDir;
process.env.WEBSITE_BACKUPS_DIR = backupsDir;

const mod = await import("../../src/lib/website-content.ts");
const { SITE_TEXT_FIELDS } = await import(
  "../../src/lib/website-editable-fields.ts"
);

let pass = 0;
let fail = 0;
function assert(name, cond, detail) {
  if (cond) {
    pass++;
    console.log(`PASS: ${name}`);
  } else {
    fail++;
    console.log(`FAIL: ${name}${detail ? ` -- ${detail}` : ""}`);
  }
}

const { payload: original, version: originalVersion } =
  await mod.readStudioContent();
const clone = (value) => structuredClone(value);
const withStudio = (patch) => {
  const payload = clone(original);
  Object.assign(payload.studio, patch);
  return payload;
};
const accepts = (name, payload) => {
  const result = mod.validateWebsitePayload(payload);
  assert(`accepts: ${name}`, result.ok, result.ok ? "" : result.errors.join(" | "));
};
const rejects = (name, payload, expectFragment) => {
  const result = mod.validateWebsitePayload(payload);
  const matched =
    !result.ok &&
    (!expectFragment || result.errors.some((e) => e.includes(expectFragment)));
  assert(
    `rejects: ${name}`,
    matched,
    result.ok ? "was accepted" : result.errors.join(" | "),
  );
};

const validCase = {
  label: "เคสลูกค้า 1",
  highlight: "3.8 เท่า",
  highlightLabel: "ยอดขายเฉลี่ยต่อเดือน",
  beforeTitle: "ก่อน · ปี 2025 ทั้งปี",
  beforeValue: "฿7.40 ล้าน",
  beforeNote: "เฉลี่ย ฿0.62 ล้าน/เดือน · 8,610 รายการ",
  afterTitle: "หลัง · ม.ค.–พ.ค. 2026",
  afterValue: "฿11.68 ล้าน",
  afterNote: "เฉลี่ย ฿2.34 ล้าน/เดือน · 15,278 รายการ",
  beforeBar: 26,
  summary: "แค่ 5 เดือนแรกของปี 2026 ทำยอดแซงทั้งปี 2025 ไปแล้ว 57.7%",
  proofImage: "/site/assets/result-case1.jpg",
};
const steps = (n) =>
  Array.from({ length: n }, (_, i) => ({ title: `ขั้น ${i + 1}`, detail: "" }));
const groups = (n) =>
  Array.from({ length: n }, (_, i) => ({ label: `กลุ่ม ${i + 1}`, keywords: "a, b" }));
const fullNewFields = {
  texts: { "nav.work": "ผลงาน", "form.undecided": "ยังไม่แน่ใจ", "hero.eyebrow": "" },
  stats: [
    { value: "50+", label: "แบรนด์" },
    { value: "", label: "" },
    { value: "120", label: "คลิป" },
    { value: "", label: "" },
  ],
  results: [validCase, { ...validCase, beforeBar: 0, proofImage: "" }],
  process: steps(4),
  serviceGroups: groups(4),
  showreel: {
    video: "/site/uploads/abc123.mp4",
    poster: "/site/uploads/abc123.jpg",
  },
  // Phase 1 (manifest 2026-12-14)
  why: [{ title: "ทีมเดียวจบ", detail: "คิด ผลิต ยิงแอด วัดผล" }, { title: "วัดผลได้", detail: "" }],
  about: { text: "ย่อหน้า 1\n\nย่อหน้า 2", image: "/site/uploads/team.jpg", imageAlt: "ทีมงาน" },
  team: [{ name: "สมชาย", role: "Creative", photo: "/site/uploads/a1b2.webp" }, { name: "สมหญิง", role: "", photo: "" }],
  testimonials: [{ quote: "ยอดขายโตจริง", name: "คุณเอ", role: "เจ้าของ", company: "ร้าน A", photo: "" }],
  faq: [{ question: "เริ่มต้นราคาเท่าไร", answer: "ขึ้นกับโจทย์\nคุยฟรีก่อน" }],
  tracking: { ga4: "G-ABC123XYZ9", metaPixel: "123456789012345", lineTag: "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d" },
};
const PHASE1_KEYS = ["why", "about", "team", "testimonials", "faq", "tracking"];

// ---- Baseline / backward compatibility -------------------------------
assert(
  "live content.js has none of the new fields (pre-first-save baseline)",
  ["texts", "stats", "results", "process", "serviceGroups", "showreel", ...PHASE1_KEYS].every(
    (key) => !(key in original.studio),
  ),
  Object.keys(original.studio).join(","),
);
accepts("content.js without any new field", clone(original));
accepts("all new fields valid", withStudio(clone(fullNewFields)));
accepts("all new sections empty", withStudio({ texts: {}, stats: [], results: [], process: [], serviceGroups: [], showreel: { video: "", poster: "" } }));
accepts("all Phase 1 sections empty", withStudio({ why: [], about: { text: "", image: "", imageAlt: "" }, team: [], testimonials: [], faq: [], tracking: { ga4: "", metaPixel: "", lineTag: "" } }));
for (const key of PHASE1_KEYS) {
  accepts(`Phase 1 field alone: ${key}`, withStudio({ [key]: clone(fullNewFields[key]) }));
}

// ---- texts --------------------------------------------------------------
rejects("texts unknown key", withStudio({ texts: { "nav.evil": "x" } }), "nav.evil");
rejects("texts __proto__-style key", withStudio({ texts: JSON.parse('{"__proto__":"x"}') }), "__proto__");
rejects("texts number value", withStudio({ texts: { "nav.work": 5 } }), "nav.work");
rejects("texts null value", withStudio({ texts: { "nav.work": null } }), "nav.work");
rejects("texts object value", withStudio({ texts: { "nav.work": { a: 1 } } }), "nav.work");
rejects("texts as array", withStudio({ texts: ["x"] }), "studio.texts");
rejects("texts as string", withStudio({ texts: "x" }), "studio.texts");
{
  const f80 = SITE_TEXT_FIELDS.find((f) => f.maxLength === 80);
  const f200 = SITE_TEXT_FIELDS.find((f) => f.maxLength === 200);
  accepts(`texts ${f80.key} at exactly 80`, withStudio({ texts: { [f80.key]: "ก".repeat(80) } }));
  rejects(`texts ${f80.key} at 81`, withStudio({ texts: { [f80.key]: "ก".repeat(81) } }), "80");
  accepts(`texts ${f200.key} at exactly 200`, withStudio({ texts: { [f200.key]: "a".repeat(200) } }));
  rejects(`texts ${f200.key} at 201`, withStudio({ texts: { [f200.key]: "a".repeat(201) } }), "200");
}
accepts(
  "texts every manifest key filled with its default",
  withStudio({ texts: Object.fromEntries(SITE_TEXT_FIELDS.map((f) => [f.key, f.default])) }),
);
assert("manifest has 67 text fields (Phase 1 + leads form)", SITE_TEXT_FIELDS.length === 67, String(SITE_TEXT_FIELDS.length));
assert("manifest no longer has hero.ctaWork", !SITE_TEXT_FIELDS.some((f) => f.key === "hero.ctaWork"));

// ---- stats --------------------------------------------------------------
rejects("stats 5 items", withStudio({ stats: Array(5).fill({ value: "1", label: "x" }) }), "4");
rejects("stats value 21 chars", withStudio({ stats: [{ value: "1".repeat(21), label: "x" }] }), "value");
rejects("stats label 61 chars", withStudio({ stats: [{ value: "1", label: "x".repeat(61) }] }), "label");
rejects("stats numeric value", withStudio({ stats: [{ value: 50, label: "x" }] }), "value");
rejects("stats item not object", withStudio({ stats: ["50+"] }), "stats[0]");
rejects("stats not array", withStudio({ stats: { value: "1" } }), "studio.stats");

// ---- results ------------------------------------------------------------
rejects("results 7 items", withStudio({ results: Array(7).fill(validCase) }), "6");
rejects("results empty highlight", withStudio({ results: [{ ...validCase, highlight: "  " }] }), "highlight");
rejects("results missing highlight", withStudio({ results: [{ ...validCase, highlight: undefined }] }), "highlight");
rejects("results highlight 21 chars", withStudio({ results: [{ ...validCase, highlight: "x".repeat(21) }] }), "highlight");
rejects("results summary 201 chars", withStudio({ results: [{ ...validCase, summary: "x".repeat(201) }] }), "summary");
rejects("results beforeNote 121 chars", withStudio({ results: [{ ...validCase, beforeNote: "x".repeat(121) }] }), "beforeNote");
rejects("results numeric label", withStudio({ results: [{ ...validCase, label: 1 }] }), "label");
rejects("results beforeBar 101", withStudio({ results: [{ ...validCase, beforeBar: 101 }] }), "beforeBar");
rejects("results beforeBar -1", withStudio({ results: [{ ...validCase, beforeBar: -1 }] }), "beforeBar");
rejects("results beforeBar string", withStudio({ results: [{ ...validCase, beforeBar: "50" }] }), "beforeBar");
rejects("results beforeBar NaN-ish null", withStudio({ results: [{ ...validCase, beforeBar: null }] }), "beforeBar");
accepts("results beforeBar 100", withStudio({ results: [{ ...validCase, beforeBar: 100 }] }));
rejects("results proofImage external https", withStudio({ results: [{ ...validCase, proofImage: "https://evil.example/x.jpg" }] }), "proofImage");
rejects("results proofImage javascript:", withStudio({ results: [{ ...validCase, proofImage: "javascript:alert(1)" }] }), "proofImage");
rejects("results proofImage protocol-relative", withStudio({ results: [{ ...validCase, proofImage: "//evil.example/x.jpg" }] }), "proofImage");
rejects("results proofImage traversal", withStudio({ results: [{ ...validCase, proofImage: "/site/uploads/../../etc/passwd" }] }), "proofImage");
rejects("results proofImage outside allowed dirs", withStudio({ results: [{ ...validCase, proofImage: "/site/content.js" }] }), "proofImage");
rejects("results proofImage numeric", withStudio({ results: [{ ...validCase, proofImage: 1 }] }), "proofImage");

// ---- process -------------------------------------------------------------
rejects("process 2 steps", withStudio({ process: steps(2) }), "3");
rejects("process 7 steps", withStudio({ process: steps(7) }), "6");
accepts("process 3 steps", withStudio({ process: steps(3) }));
accepts("process 6 steps", withStudio({ process: steps(6) }));
rejects("process empty title", withStudio({ process: [...steps(2), { title: "", detail: "x" }] }), "title");
rejects("process title 61", withStudio({ process: [...steps(2), { title: "x".repeat(61), detail: "" }] }), "title");
rejects("process detail 161", withStudio({ process: [...steps(2), { title: "x", detail: "x".repeat(161) }] }), "detail");

// ---- serviceGroups -------------------------------------------------------
rejects("serviceGroups 7", withStudio({ serviceGroups: groups(7) }), "6");
accepts("serviceGroups 1", withStudio({ serviceGroups: groups(1) }));
rejects("serviceGroups empty label", withStudio({ serviceGroups: [{ label: "", keywords: "a" }] }), "label");
rejects("serviceGroups label 41", withStudio({ serviceGroups: [{ label: "x".repeat(41), keywords: "" }] }), "label");
rejects("serviceGroups keywords 301", withStudio({ serviceGroups: [{ label: "x", keywords: "k".repeat(301) }] }), "keywords");
rejects("serviceGroups keywords array", withStudio({ serviceGroups: [{ label: "x", keywords: ["a"] }] }), "keywords");

// ---- showreel ------------------------------------------------------------
rejects("showreel video external", withStudio({ showreel: { video: "https://evil.example/x.mp4", poster: "" } }), "video");
rejects("showreel video javascript:", withStudio({ showreel: { video: "javascript:alert(1)", poster: "" } }), "video");
rejects("showreel video not .mp4", withStudio({ showreel: { video: "/site/uploads/x.jpg", poster: "" } }), "video");
rejects("showreel poster .mp4", withStudio({ showreel: { video: "", poster: "/site/uploads/x.mp4" } }), "poster");
rejects("showreel poster external", withStudio({ showreel: { video: "", poster: "https://evil.example/x.jpg" } }), "poster");
rejects("showreel as string", withStudio({ showreel: "/site/assets/showreel.mp4" }), "showreel");
accepts("showreel video only (assets dir)", withStudio({ showreel: { video: "/site/assets/showreel.mp4", poster: "" } }));

// ---- Phase 1: texts keys -------------------------------------------------
rejects("texts removed key hero.ctaWork", withStudio({ texts: { "hero.ctaWork": "ดูผลงาน" } }), "hero.ctaWork");
for (const key of ["hero.ctaPrimary", "results.cta", "why.eyebrow", "why.title", "why.subtitle", "about.eyebrow", "about.title", "testimonials.eyebrow", "testimonials.title", "faq.title", "case.objective", "case.action", "case.result", "consent.text", "consent.more", "consent.accept", "consent.decline"]) {
  accepts(`texts new key ${key}`, withStudio({ texts: { [key]: "x" } }));
}
for (const key of ["form.consent", "form.consentLink", "form.submit", "form.sending", "form.success", "form.errorRequired", "form.errorConsent", "form.errorPhone", "form.errorRateLimit", "form.errorFailed", "form.errorNetwork"]) {
  accepts(`texts leads-form key ${key}`, withStudio({ texts: { [key]: "x" } }));
}
rejects("texts form.submit 41 chars", withStudio({ texts: { "form.submit": "x".repeat(41) } }), "form.submit");
rejects("texts consent.accept 31 chars", withStudio({ texts: { "consent.accept": "x".repeat(31) } }), "consent.accept");
rejects("texts case.result 41 chars", withStudio({ texts: { "case.result": "x".repeat(41) } }), "case.result");

// ---- Phase 1: why ----------------------------------------------------------
const whys = (n) => Array.from({ length: n }, (_, i) => ({ title: `ข้อ ${i + 1}`, detail: "" }));
accepts("why 6 items", withStudio({ why: whys(6) }));
rejects("why 7 items", withStudio({ why: whys(7) }), "6");
rejects("why empty title", withStudio({ why: [{ title: " ", detail: "x" }] }), "why[0].title");
rejects("why title 61", withStudio({ why: [{ title: "x".repeat(61), detail: "" }] }), "title");
rejects("why detail 241", withStudio({ why: [{ title: "x", detail: "x".repeat(241) }] }), "detail");
rejects("why numeric detail", withStudio({ why: [{ title: "x", detail: 5 }] }), "detail");
rejects("why not array", withStudio({ why: { title: "x" } }), "studio.why");

// ---- Phase 1: about --------------------------------------------------------
accepts("about text 1500", withStudio({ about: { text: "x".repeat(1500), image: "", imageAlt: "" } }));
rejects("about text 1501", withStudio({ about: { text: "x".repeat(1501), image: "", imageAlt: "" } }), "about.text");
rejects("about imageAlt 121", withStudio({ about: { text: "", image: "", imageAlt: "x".repeat(121) } }), "imageAlt");
rejects("about image external https", withStudio({ about: { text: "x", image: "https://evil.example/a.jpg", imageAlt: "" } }), "about.image");
rejects("about image javascript:", withStudio({ about: { text: "x", image: "javascript:alert(1)", imageAlt: "" } }), "about.image");
rejects("about image data: URI", withStudio({ about: { text: "x", image: "data:image/svg+xml,<svg onload=alert(1)>", imageAlt: "" } }), "about.image");
rejects("about image attribute-breaking quote", withStudio({ about: { text: "x", image: '/site/uploads/a.jpg" onerror="alert(1)', imageAlt: "" } }), "about.image");
rejects("about image html in filename", withStudio({ about: { text: "x", image: "/site/uploads/<script>.jpg", imageAlt: "" } }), "about.image");
rejects("about image .svg", withStudio({ about: { text: "x", image: "/site/uploads/a.svg", imageAlt: "" } }), "about.image");
rejects("about image .mp4", withStudio({ about: { text: "x", image: "/site/uploads/a.mp4", imageAlt: "" } }), "about.image");
rejects("about image traversal", withStudio({ about: { text: "x", image: "/site/uploads/../content.jpg", imageAlt: "" } }), "about.image");
rejects("about as string", withStudio({ about: "hello" }), "studio.about");
rejects("about text number", withStudio({ about: { text: 1 } }), "about.text");

// ---- Phase 1: team ---------------------------------------------------------
const members = (n) => Array.from({ length: n }, (_, i) => ({ name: `คน ${i + 1}`, role: "", photo: "" }));
accepts("team 12", withStudio({ team: members(12) }));
rejects("team 13", withStudio({ team: members(13) }), "12");
rejects("team empty name", withStudio({ team: [{ name: "", role: "x", photo: "" }] }), "team[0].name");
rejects("team role 61", withStudio({ team: [{ name: "x", role: "x".repeat(61), photo: "" }] }), "role");
rejects("team photo external", withStudio({ team: [{ name: "x", role: "", photo: "https://evil.example/p.png" }] }), "photo");
rejects("team photo protocol-relative", withStudio({ team: [{ name: "x", role: "", photo: "//evil.example/p.png" }] }), "photo");

// ---- Phase 1: testimonials -------------------------------------------------
const quote = { quote: "ดีมาก", name: "คุณบี", role: "", company: "", photo: "" };
accepts("testimonials 9", withStudio({ testimonials: Array(9).fill(quote) }));
rejects("testimonials 10", withStudio({ testimonials: Array(10).fill(quote) }), "9");
rejects("testimonials empty quote", withStudio({ testimonials: [{ ...quote, quote: "" }] }), "quote");
rejects("testimonials empty name", withStudio({ testimonials: [{ ...quote, name: "" }] }), "name");
rejects("testimonials quote 401", withStudio({ testimonials: [{ ...quote, quote: "x".repeat(401) }] }), "quote");
rejects("testimonials company 61", withStudio({ testimonials: [{ ...quote, company: "x".repeat(61) }] }), "company");
rejects("testimonials photo javascript:", withStudio({ testimonials: [{ ...quote, photo: "javascript:alert(1)" }] }), "photo");
// Plain text is rendered with textContent on the site, so markup in a quote
// is stored verbatim and shown as text -- validation doesn't need to strip it.
accepts("testimonials quote containing markup (rendered as text)", withStudio({ testimonials: [{ ...quote, quote: "<img src=x onerror=alert(1)>" }] }));

// ---- Phase 1: faq ----------------------------------------------------------
const qa = { question: "ถาม", answer: "ตอบ" };
accepts("faq 20", withStudio({ faq: Array(20).fill(qa) }));
rejects("faq 21", withStudio({ faq: Array(21).fill(qa) }), "20");
rejects("faq empty question", withStudio({ faq: [{ ...qa, question: "" }] }), "question");
rejects("faq empty answer", withStudio({ faq: [{ ...qa, answer: "" }] }), "answer");
rejects("faq question 161", withStudio({ faq: [{ ...qa, question: "x".repeat(161) }] }), "question");
rejects("faq answer 1001", withStudio({ faq: [{ ...qa, answer: "x".repeat(1001) }] }), "answer");

// ---- Phase 1: tracking -----------------------------------------------------
const tracking = (patch) => withStudio({ tracking: { ...fullNewFields.tracking, ...patch } });
accepts("tracking all empty", withStudio({ tracking: {} }));
accepts("tracking ga4 only", withStudio({ tracking: { ga4: "G-1234" } }));
rejects("tracking ga4 lower-case", tracking({ ga4: "g-abc123" }), "ga4");
rejects("tracking ga4 UA- legacy id", tracking({ ga4: "UA-12345-1" }), "ga4");
rejects("tracking ga4 too short", tracking({ ga4: "G-123" }), "ga4");
rejects("tracking ga4 script injection", tracking({ ga4: "G-ABC');alert(1);//" }), "ga4");
rejects("tracking ga4 with whitespace", tracking({ ga4: " G-ABC123 " }), "ga4");
rejects("tracking metaPixel 7 digits", tracking({ metaPixel: "1234567" }), "metaPixel");
rejects("tracking metaPixel 21 digits", tracking({ metaPixel: "1".repeat(21) }), "metaPixel");
rejects("tracking metaPixel number type", tracking({ metaPixel: 123456789 }), "metaPixel");
rejects("tracking metaPixel html", tracking({ metaPixel: "12345678<script>" }), "metaPixel");
rejects("tracking lineTag upper-case", tracking({ lineTag: "1A2B3C4D-5E6F-7A8B-9C0D-1E2F3A4B5C6D" }), "lineTag");
rejects("tracking lineTag too short", tracking({ lineTag: "abc-123" }), "lineTag");
rejects("tracking lineTag javascript:", tracking({ lineTag: "javascript:alert(1)" }), "lineTag");
rejects("tracking unknown key", tracking({ gtm: "GTM-XXXX" }), "gtm");
rejects("tracking as string", withStudio({ tracking: "G-ABC123" }), "studio.tracking");
{
  const result = mod.validateWebsitePayload(tracking({ ga4: "bad" }));
  assert(
    "tracking error message states the correct format",
    !result.ok && result.errors.some((e) => e.includes("ga4") && e.includes("G-") && e.includes("เช่น")),
    result.ok ? "was accepted" : result.errors.join(" | "),
  );
}

// ---- Existing rules still enforced ------------------------------------
rejects("existing: contactLine javascript:", withStudio({ contactLine: "javascript:alert(1)" }), "contactLine");

// ---- Round-trip against the scratch copy -------------------------------
{
  const extraField = { keepMe: { nested: [1, "two"] } };
  const payload = withStudio({ ...clone(fullNewFields), ...extraField });
  const validated = mod.validateWebsitePayload(payload);
  assert("round-trip payload validates", validated.ok);

  const written = await mod.writeStudioContent(validated.value, originalVersion);
  const v2 = written.version;
  assert("audit: write returns previousVersion = version it replaced", written.previousVersion === originalVersion);
  assert("audit: write returns the backup filename it took", /^content\.js\.bak-\d{8}-\d{6}-[0-9a-f]{4}$/.test(written.backup));
  const { payload: reread, version: v3 } = await mod.readStudioContent();
  assert("round-trip: version returned by write matches re-read", v2 === v3);
  assert("round-trip: every field survives (new + legacy + unknown)", isDeepStrictEqual(reread, payload));
  for (const key of Object.keys(original.studio)) {
    assert(`round-trip: legacy studio.${key} unchanged`, isDeepStrictEqual(reread.studio[key], original.studio[key]));
  }
  assert("round-trip: featuredPortfolioBrands unchanged", isDeepStrictEqual(reread.featuredPortfolioBrands, original.featuredPortfolioBrands));

  const backups = (await readdir(backupsDir)).filter((n) => n.startsWith("content.js.bak-"));
  assert("round-trip: previous content.js backed up", backups.length === 1);
  const backupRaw = await readFile(path.join(backupsDir, backups[0]));
  assert("round-trip: backup is byte-identical to the source", backupRaw.equals(await readFile(SOURCE)));
  assert("audit: returned backup name is the file on disk", backups[0] === written.backup);
  {
    const listed = await mod.listBackups();
    assert("audit: listBackups gives each backup's content version", listed.length === 1 && listed[0].version === originalVersion);
  }

  // Old-shape file written back unchanged still round-trips (no new fields
  // get invented on save).
  const { version: v4 } = await mod.writeStudioContent(clone(original), v3);
  const { payload: rereadOld } = await mod.readStudioContent();
  assert("round-trip: old-shape payload writes back without new fields", isDeepStrictEqual(rereadOld, original));
  assert("round-trip: version changes on content change", v4 !== v3);

  // Restore reports what it replaced and its own safety snapshot.
  const restored = await mod.restoreBackup(written.backup);
  assert("audit: restore returns version of the restored content", restored.version === originalVersion);
  assert("audit: restore returns previousVersion it overwrote", restored.previousVersion === v4);
  assert("audit: restore returns a new safety backup name", restored.backup !== written.backup && /^content\.js\.bak-/.test(restored.backup));
}

await rm(scratch, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
