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
};

// ---- Baseline / backward compatibility -------------------------------
assert(
  "live content.js has none of the new fields (pre-first-save baseline)",
  ["texts", "stats", "results", "process", "serviceGroups", "showreel"].every(
    (key) => !(key in original.studio),
  ),
  Object.keys(original.studio).join(","),
);
accepts("content.js without any new field", clone(original));
accepts("all new fields valid", withStudio(clone(fullNewFields)));
accepts("all new sections empty", withStudio({ texts: {}, stats: [], results: [], process: [], serviceGroups: [], showreel: { video: "", poster: "" } }));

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
assert("manifest has 40 text fields", SITE_TEXT_FIELDS.length === 40, String(SITE_TEXT_FIELDS.length));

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

// ---- Existing rules still enforced ------------------------------------
rejects("existing: contactLine javascript:", withStudio({ contactLine: "javascript:alert(1)" }), "contactLine");

// ---- Round-trip against the scratch copy -------------------------------
{
  const extraField = { keepMe: { nested: [1, "two"] } };
  const payload = withStudio({ ...clone(fullNewFields), ...extraField });
  const validated = mod.validateWebsitePayload(payload);
  assert("round-trip payload validates", validated.ok);

  const { version: v2 } = await mod.writeStudioContent(validated.value, originalVersion);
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

  // Old-shape file written back unchanged still round-trips (no new fields
  // get invented on save).
  const { version: v4 } = await mod.writeStudioContent(clone(original), v3);
  const { payload: rereadOld } = await mod.readStudioContent();
  assert("round-trip: old-shape payload writes back without new fields", isDeepStrictEqual(rereadOld, original));
  assert("round-trip: version changes on content change", v4 !== v3);
}

await rm(scratch, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
