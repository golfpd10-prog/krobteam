// Form-level round-trip for /dashboard/website (WebsiteExtraSections.tsx):
// content.js studio -> draftFromStudio -> extraFieldsToPayload ->
// validateWebsitePayload. Uses jiti (already in node_modules) because the
// conversion lives in a .tsx client file plain Node can't load.
//
//   node scripts/tests/website-form-roundtrip-tests.mjs
//
// Only READS content.js (WEBSITE_TEST_SOURCE overrides the path); writes
// nothing anywhere.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { createJiti } = await import(path.join(root, "node_modules/jiti/lib/jiti.mjs"));
const jiti = createJiti(import.meta.url, { alias: { "@": root + "/src" }, jsx: true });
const extra = await jiti.import(root + "/src/components/dashboard/WebsiteExtraSections.tsx");
const content = await jiti.import(root + "/src/lib/website-content.ts");
const src = readFileSync(process.env.WEBSITE_TEST_SOURCE || "/var/www/krobteam/site/content.js", "utf8");
const studio = JSON.parse(src.slice(src.indexOf("const studio = ") + 15).replace(/;\s*$/, ""));
const brands = JSON.parse(src.slice(src.indexOf("= ") + 2, src.indexOf("const studio")).replace(/;\s*$/, ""));
let pass = 0, fail = 0;
const ok = (n, c, d = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"}: ${n}${c ? "" : " -- " + d}`); };
const known = ["brand","email","heroImage","headline","intro","reels","projects","services","customers","contactPhone","contactLine","contactFacebook","contactTikTok","contactMap","contactAddress","contactInstagram"];
const base = Object.fromEntries(known.map((k) => [k, studio[k]]));

// 1. untouched live content -> no new keys at all
const p0 = extra.extraFieldsToPayload(extra.draftFromStudio(studio));
ok("untouched live content adds no keys", Object.keys(p0).length === 0, JSON.stringify(p0));

// 2. full Phase 1 content survives draft -> payload and validates
const phase1 = {
  why: [{ title: "a", detail: "" }],
  about: { text: "x", image: "/site/uploads/a.jpg", imageAlt: "" },
  team: [{ name: "n", role: "", photo: "" }],
  testimonials: [{ quote: "q", name: "n", role: "", company: "", photo: "" }],
  faq: [{ question: "q", answer: "a" }],
  tracking: { ga4: "G-ABCD12", metaPixel: "", lineTag: "" },
  texts: { "hero.ctaPrimary": "คุยเลย", "hero.ctaWork": "ดูผลงาน" },
  someFutureKey: { keep: true },
};
const p1 = extra.extraFieldsToPayload(extra.draftFromStudio({ ...studio, ...phase1 }));
for (const k of ["why", "about", "team", "testimonials", "faq"]) ok(`${k} round-trips`, isDeepStrictEqual(p1[k], phase1[k]), JSON.stringify(p1[k]));
ok("tracking drops empty ids", isDeepStrictEqual(p1.tracking, { ga4: "G-ABCD12" }), JSON.stringify(p1.tracking));
ok("texts drops removed key hero.ctaWork", isDeepStrictEqual(p1.texts, { "hero.ctaPrimary": "คุยเลย" }), JSON.stringify(p1.texts));
ok("unknown studio key carried through", isDeepStrictEqual(p1.someFutureKey, { keep: true }));
const v = content.validateWebsitePayload({ featuredPortfolioBrands: brands, studio: { ...base, ...p1 } });
ok("form payload validates server-side", v.ok, v.ok ? "" : v.errors.join(" | "));

// 3. emptied sections are dropped, not written as empty shells
const d = extra.draftFromStudio({ ...studio, ...phase1 });
const p2 = extra.extraFieldsToPayload({ ...d, why: [], team: [], testimonials: [], faq: [], about: { text: "", image: "", imageAlt: "" }, tracking: { ga4: "", metaPixel: "", lineTag: "" } });
ok("cleared Phase 1 sections omitted", ["why","about","team","testimonials","faq","tracking"].every((k) => !(k in p2)), Object.keys(p2).join(","));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
