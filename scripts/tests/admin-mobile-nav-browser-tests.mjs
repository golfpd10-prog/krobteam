// Headless-browser tests for the admin mobile navigation drawer
// (src/components/layout/AdminMobileNav.tsx), against a LOCAL dev server on
// a throwaway database (see admin-security-http-tests.mjs for the setup).
//
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
//   CHROMIUM=/root/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome \
//   BASE_URL=http://localhost:3002 ADMIN_EMAIL=... ADMIN_PASSWORD_FILE=... SHOTS_DIR=/tmp/shots \
//     node scripts/tests/admin-mobile-nav-browser-tests.mjs
//
// Pages: /dashboard, /dashboard/website, /dashboard/leads at 375 (mobile),
// (Use localhost, not 127.0.0.1: next dev blocks its client bundle for
// other origins, so the page never hydrates.)
// 767 (just below md), 768 (tablet) and 1280 (desktop) px.
import { readFile } from "node:fs/promises";
import path from "node:path";

const base = process.env.BASE_URL || "http://127.0.0.1:3002";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error("Refusing to run: BASE_URL must be localhost");
  process.exit(2);
}
const playwright = await import(path.join(process.env.PLAYWRIGHT_CORE, "index.js"));
const chromium = playwright.chromium ?? playwright.default?.chromium;
const shots = process.env.SHOTS_DIR || "";

let pass = 0;
let fail = 0;
function assert(name, cond, detail = "") {
  if (cond) pass++;
  else fail++;
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}${cond || !detail ? "" : ` -- ${detail}`}`);
}

const loginResponse = await fetch(base + "/api/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.55" },
  body: JSON.stringify({
    email: process.env.ADMIN_EMAIL || "admin@example.test",
    password: (await readFile(process.env.ADMIN_PASSWORD_FILE, "utf8")).trim(),
  }),
});
const token = (loginResponse.headers.get("set-cookie") || "").match(/krobteam_session=([^;]+)/)?.[1];
if (!token) {
  console.error("login failed");
  process.exit(1);
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--no-sandbox"] });
const context = await browser.newContext();
await context.addCookies([{ name: "krobteam_session", value: token, domain: new URL(base).hostname, path: "/", httpOnly: true }]);
const page = await context.newPage();
page.setDefaultTimeout(90_000);

const consoleErrors = [];
page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
page.on("pageerror", (error) => consoleErrors.push(String(error)));
// Dev mode hydrates late: wait until React has attached to the hamburger
// before clicking it (a pre-hydration click is a no-op).
const hydrated = () =>
  page.waitForFunction(() => {
    const button = document.querySelector('[aria-controls="admin-mobile-nav"]');
    return !!button && Object.keys(button).some((key) => key.startsWith("__reactProps"));
  });
const hamburger = page.getByRole("button", { name: "เปิดเมนู", exact: true });
const dialog = page.getByRole("dialog", { name: "เมนูหลัก" });
const focusInDialog = () => page.evaluate(() => !!document.activeElement?.closest("#admin-mobile-nav"));
const overflowX = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const staticSidebarVisible = () =>
  page.evaluate(() => {
    const aside = [...document.querySelectorAll("aside")].find((el) => !el.closest("#admin-mobile-nav"));
    return !!aside && aside.getBoundingClientRect().width > 0 && getComputedStyle(aside).display !== "none";
  });

for (const route of ["/dashboard", "/dashboard/website", "/dashboard/leads"]) {
  // ---- Mobile ----
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(base + route, { waitUntil: "networkidle" });
  await hydrated();
  const tag = `${route} @375`;
  assert(`${tag}: static sidebar hidden`, !(await staticSidebarVisible()));
  assert(`${tag}: hamburger visible`, await hamburger.isVisible());
  assert(`${tag}: no horizontal page overflow`, (await overflowX()) <= 0, `overflow ${await overflowX()}px`);
  if (shots) await page.screenshot({ path: path.join(shots, `${route.replaceAll("/", "_")}-375-closed.png`), fullPage: false });

  await hamburger.click();
  await dialog.waitFor({ state: "visible" });
  assert(`${tag}: drawer opens as modal dialog`, (await dialog.getAttribute("aria-modal")) === "true");
  assert(`${tag}: aria-expanded true`, (await hamburger.getAttribute("aria-expanded")) === "true");
  assert(`${tag}: focus moves to close button`, await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "ปิดเมนู"));
  assert(`${tag}: page scroll locked`, (await page.evaluate(() => document.body.style.overflow)) === "hidden");
  const box = await dialog.boundingBox();
  assert(`${tag}: drawer on the left, 256px`, box && box.x === 0 && Math.round(box.width) === 256, JSON.stringify(box));
  if (shots) await page.screenshot({ path: path.join(shots, `${route.replaceAll("/", "_")}-375-open.png`) });

  let trapped = true;
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    trapped &&= await focusInDialog();
  }
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Shift+Tab");
    trapped &&= await focusInDialog();
  }
  assert(`${tag}: Tab / Shift+Tab stay inside drawer`, trapped);

  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert(`${tag}: Esc closes`, true);
  assert(`${tag}: focus returns to hamburger`, await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "เปิดเมนู"));
  assert(`${tag}: scroll lock released`, (await page.evaluate(() => document.body.style.overflow)) === "");

  await hamburger.click();
  await dialog.waitFor({ state: "visible" });
  await page.mouse.click(360, 400); // scrim, right of the 256px drawer
  await dialog.waitFor({ state: "detached" });
  assert(`${tag}: tap outside closes`, true);

  await hamburger.click();
  await dialog.waitFor({ state: "visible" });
  await page.getByRole("button", { name: "ปิดเมนู", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  assert(`${tag}: close button closes`, true);
}

// Nav link inside the drawer navigates and closes it.
{
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(base + "/dashboard", { waitUntil: "networkidle" });
  await hydrated();
  await hamburger.click();
  await dialog.waitFor({ state: "visible" });
  await dialog.getByRole("link", { name: /ผู้สนใจ/ }).click();
  await page.waitForURL("**/dashboard/leads");
  await dialog.waitFor({ state: "detached" });
  assert("drawer link: navigates to /dashboard/leads and closes", true);
  const current = await page.evaluate(() => [...document.querySelectorAll('aside a[aria-current="page"]')].map((a) => a.getAttribute("href")));
  assert("drawer link: only the leads item is aria-current (Dashboard not)", current.length > 0 && current.every((href) => href === "/dashboard/leads"), JSON.stringify(current));
}

// Growing past md while open closes the drawer.
{
  await page.setViewportSize({ width: 375, height: 812 });
  await hamburger.click();
  await dialog.waitFor({ state: "visible" });
  await page.setViewportSize({ width: 1024, height: 800 });
  await dialog.waitFor({ state: "detached" });
  assert("resize to desktop while open: drawer closes", true);
  assert("resize to desktop: scroll lock released", (await page.evaluate(() => document.body.style.overflow)) === "");
}

// 767 = still mobile; 768 / 1024 / 1280 = static sidebar, no hamburger.
for (const width of [767, 768, 1024, 1280]) {
  for (const route of ["/dashboard", "/dashboard/website", "/dashboard/leads"]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + route, { waitUntil: "networkidle" });
    const mobile = width < 768;
    assert(`${route} @${width}: hamburger ${mobile ? "shown" : "hidden"}`, (await hamburger.isVisible()) === mobile);
    assert(`${route} @${width}: static sidebar ${mobile ? "hidden" : "shown"}`, (await staticSidebarVisible()) === !mobile);
    assert(`${route} @${width}: no horizontal page overflow`, (await overflowX()) <= 0, `overflow ${await overflowX()}px`);
    if (shots && (width === 768 || width === 1280)) await page.screenshot({ path: path.join(shots, `${route.replaceAll("/", "_")}-${width}.png`) });
  }
}

const relevantErrors = consoleErrors.filter((text) => /hydrat|AdminMobileNav|Sidebar|Maximum update/i.test(text));
assert("no hydration/nav console errors", relevantErrors.length === 0, relevantErrors.slice(0, 3).join(" | "));

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
