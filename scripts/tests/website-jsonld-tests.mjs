// Tests for the JSON-LD rewrite (src/lib/website-jsonld.ts) and its wiring
// into writeStudioContent() (src/lib/website-content.ts).
//
//   node --experimental-strip-types scripts/tests/website-jsonld-tests.mjs
//
// Reads the live /var/www/krobteam/site/{index.html,content.js} only to
// copy them into a temp dir; every write goes to that temp dir. Override
// the sources with WEBSITE_TEST_SITE_DIR=<dir>.
import { register } from "node:module";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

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

const SOURCE_DIR = process.env.WEBSITE_TEST_SITE_DIR || "/var/www/krobteam/site";
const scratch = await mkdtemp(path.join(tmpdir(), "website-jsonld-test-"));
const siteDir = path.join(scratch, "site");
const backupsDir = path.join(scratch, "backups");
await mkdir(siteDir, { recursive: true });
await copyFile(path.join(SOURCE_DIR, "content.js"), path.join(siteDir, "content.js"));
await copyFile(path.join(SOURCE_DIR, "index.html"), path.join(siteDir, "index.html"));
process.env.WEBSITE_SITE_DIR = siteDir;
process.env.WEBSITE_BACKUPS_DIR = backupsDir;

const ld = await import("../../src/lib/website-jsonld.ts");
const content = await import("../../src/lib/website-content.ts");

let pass = 0;
let fail = 0;
function assert(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail ? ` -- ${detail}` : ""}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const extract = (html) => {
  const s = html.indexOf(ld.LD_START_MARKER) + ld.LD_START_MARKER.length;
  const e = html.indexOf(ld.LD_END_MARKER);
  const inner = html.slice(s, e);
  return JSON.parse(inner.replace(/^<script type="application\/ld\+json">/, "").replace(/<\/script>$/, ""));
};
const outside = (html) => {
  const s = html.indexOf(ld.LD_START_MARKER);
  const e = html.indexOf(ld.LD_END_MARKER);
  return html.slice(0, s) + html.slice(e);
};

// ---- Pure helpers -------------------------------------------------------
assert("phone (66+)96-194-2419", ld.normalizeThaiPhone("(66+)96-194-2419") === "+66961942419");
assert("phone 096-194-2419", ld.normalizeThaiPhone("096-194-2419") === "+66961942419");
assert("phone +66 96 194 2419", ld.normalizeThaiPhone("+66 96 194 2419") === "+66961942419");
assert("phone no digits -> empty", ld.normalizeThaiPhone("โทรหาเรา") === "");

{
  const a = ld.parseThaiAddress("42/14 โครงการบ้านกลางเมือง101สเตชั่น ถนนลาดพร้าว101 ซอย42 แขวงคลองจั่น เขตบางกะปิ จังหวัดกรุงเทพมหานคร 10240");
  assert("address: Bangkok split matches the hand-written block", eq(a, {
    "@type": "PostalAddress",
    streetAddress: "42/14 โครงการบ้านกลางเมือง101สเตชั่น ถนนลาดพร้าว101 ซอย42 แขวงคลองจั่น",
    addressLocality: "เขตบางกะปิ",
    addressRegion: "กรุงเทพมหานคร",
    postalCode: "10240",
    addressCountry: "TH",
  }), JSON.stringify(a));
  const b = ld.parseThaiAddress("99/1 หมู่ 3 ตำบลสุเทพ อำเภอเมืองเชียงใหม่ จังหวัดเชียงใหม่ 50200");
  assert("address: province split", b.addressRegion === "เชียงใหม่" && b.addressLocality === "อำเภอเมืองเชียงใหม่" && b.postalCode === "50200" && b.streetAddress === "99/1 หมู่ 3 ตำบลสุเทพ", JSON.stringify(b));
  const c = ld.parseThaiAddress("ออฟฟิศชั้น 3 อาคารเอ");
  assert("address: unparseable stays whole in streetAddress", eq(c, { "@type": "PostalAddress", streetAddress: "ออฟฟิศชั้น 3 อาคารเอ", addressCountry: "TH" }), JSON.stringify(c));
}

// ---- Against the real index.html + content.js ----------------------------
const originalHtml = await readFile(path.join(siteDir, "index.html"), "utf8");
const { payload } = await content.readStudioContent();
const before = extract(originalHtml);
{
  const r = ld.rewriteIndexJsonLd(originalHtml, payload.studio);
  assert("real files: rewrite produced html", r.status === "updated" || r.status === "unchanged", r.status);
  const after = extract(r.html);
  assert("real files: html outside the markers byte-identical", outside(r.html) === outside(originalHtml));
  for (const key of ["@context", "@type", "alternateName", "url", "logo", "image", "description", "hasMap", "areaServed"]) {
    assert(`real files: kept ${key}`, eq(after[key], before[key]));
  }
  assert("real files: key order preserved", eq(Object.keys(after), Object.keys(before)), Object.keys(after).join(","));
  for (const key of ["name", "email", "telephone", "address"]) {
    assert(`real files: ${key} regenerated identical to current`, eq(after[key], before[key]), `${JSON.stringify(before[key])} -> ${JSON.stringify(after[key])}`);
  }
  console.log("     sameAs before:", JSON.stringify(before.sameAs));
  console.log("     sameAs after: ", JSON.stringify(after.sameAs));
  assert("real files: sameAs = facebook, instagram, line from content.js", eq(after.sameAs, [payload.studio.contactFacebook, payload.studio.contactInstagram, payload.studio.contactLine]));
}

// ---- Edits flow through; injection is neutralized ------------------------
{
  const studio = {
    ...payload.studio,
    brand: { ...payload.studio.brand, first: "Krob", second: "Team" },
    email: "hello@krobteam.com",
    contactPhone: "02-123-4567",
    contactAddress: 'ถนน </script><script>alert(1)</script> แขวงคลองจั่น เขตบางกะปิ กรุงเทพมหานคร 10240',
    contactTikTok: "https://www.tiktok.com/@krobteam",
  };
  const r = ld.rewriteIndexJsonLd(originalHtml, studio);
  const inner = r.html.slice(r.html.indexOf(ld.LD_START_MARKER), r.html.indexOf(ld.LD_END_MARKER));
  assert("injection: exactly one </script> inside the block", inner.split("</script>").length === 2);
  assert("injection: no raw '<script>alert'", !r.html.includes("<script>alert"));
  const after = extract(r.html);
  assert("injection: value round-trips through JSON.parse", after.address.streetAddress.includes("</script><script>alert(1)</script>"));
  assert("edit: email", after.email === "hello@krobteam.com");
  assert("edit: phone", after.telephone === "+6621234567");
  assert("edit: tiktok appended to sameAs", after.sameAs.at(-1) === "https://www.tiktok.com/@krobteam");
  const noLinks = ld.buildJsonLd(before, { ...studio, contactFacebook: "", contactInstagram: "", contactLine: "", contactTikTok: "" });
  assert("edit: all links empty -> sameAs removed", !("sameAs" in noLinks));
}

// ---- Missing / broken markers --------------------------------------------
assert("skip: no markers", ld.rewriteIndexJsonLd("<html></html>", payload.studio).status === "skipped");
assert("skip: start only", ld.rewriteIndexJsonLd("<!--ld:start--><script type=\"application/ld+json\">{}</script>", payload.studio).status === "skipped");
assert("skip: unparseable JSON", ld.rewriteIndexJsonLd("<!--ld:start--><script type=\"application/ld+json\">{oops</script><!--ld:end-->", payload.studio).status === "skipped");
assert("skip: duplicate marker pairs", ld.rewriteIndexJsonLd(originalHtml + "<!--ld:start--><!--ld:end-->", payload.studio).status === "skipped");

// ---- writeStudioContent wiring (temp dir) ----------------------------------
{
  const { version } = await content.readStudioContentRaw();
  const edited = structuredClone(payload);
  edited.studio.email = "hello@krobteam.com";
  const r1 = await content.writeStudioContent(edited, version);
  assert("save: jsonLd updated", r1.jsonLd.status === "updated", JSON.stringify(r1.jsonLd));
  const html1 = await readFile(path.join(siteDir, "index.html"), "utf8");
  assert("save: index.html email updated", extract(html1).email === "hello@krobteam.com");
  assert("save: index.html outside markers unchanged", outside(html1) === outside(originalHtml));
  const mode = (await stat(path.join(siteDir, "index.html"))).mode & 0o777;
  assert("save: index.html mode 644", mode === 0o644, mode.toString(8));
  const backups = await readdir(backupsDir);
  const indexBackups = backups.filter((n) => n.startsWith("index.html.bak-"));
  assert("save: index.html backed up once", indexBackups.length === 1, backups.join(","));
  assert("save: backup is the pre-save index.html", (await readFile(path.join(backupsDir, indexBackups[0]), "utf8")) === originalHtml);
  assert("save: no temp files left", !(await readdir(siteDir)).some((n) => n.includes(".tmp-")));
  assert("save: index backups not offered for restore", (await content.listBackups()).every((b) => b.filename.startsWith("content.js.bak-")));

  const r2 = await content.writeStudioContent(edited, r1.version);
  assert("save again unchanged: jsonLd unchanged, no new index backup", r2.jsonLd.status === "unchanged" && (await readdir(backupsDir)).filter((n) => n.startsWith("index.html.bak-")).length === 1, JSON.stringify(r2.jsonLd));

  await writeFile(path.join(siteDir, "index.html"), originalHtml.replace("<!--ld:start-->", "").replace("<!--ld:end-->", ""));
  edited.studio.email = "contact@krobteam.com";
  const r3 = await content.writeStudioContent(edited, r2.version);
  assert("save without markers: content.js still saved, jsonLd skipped", r3.jsonLd.status === "skipped" && (await content.readStudioContent()).payload.studio.email === "contact@krobteam.com", JSON.stringify(r3.jsonLd));

  await rm(path.join(siteDir, "index.html"));
  const r4 = await content.writeStudioContent(edited, r3.version);
  assert("save without index.html: skipped, no throw", r4.jsonLd.status === "skipped");
}

await rm(scratch, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
