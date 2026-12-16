// Tests for src/lib/resend.ts sendEmail()'s return value (Resend message id,
// 2026-12-16). fetch is stubbed -- no network call is ever made.
//
//   node --experimental-strip-types scripts/tests/resend-tests.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { sendEmail, EmailSendError } = await import(path.join(root, "src/lib/resend.ts"));

let pass = 0;
let fail = 0;
function assert(name, cond, detail = "") {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail ? ` -- ${detail}` : ""}`); }
}

let lastRequest = null;
function stub(status, body) {
  globalThis.fetch = async (url, init) => {
    lastRequest = { url, init };
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
}
const input = { to: "a@example.test", cc: ["b@example.test"], subject: "s", html: "<p>h</p>" };

process.env.RESEND_API_KEY = "re_test_dummy";

stub(200, { id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c" });
assert("returns Resend message id", (await sendEmail(input)).id === "4ef9a417-02e9-4d39-ad75-9611e0fcc33c");
assert("still sends cc", JSON.parse(lastRequest.init.body).cc[0] === "b@example.test");

stub(200, { id: "bad id\nwith newline" });
assert("unsafe id -> null (never logged raw)", (await sendEmail(input)).id === null);

stub(200, "not json");
assert("non-JSON success body -> id null, no throw", (await sendEmail(input)).id === null);

stub(200, {});
assert("missing id -> null", (await sendEmail(input)).id === null);

stub(422, { message: "invalid" });
try { await sendEmail(input); assert("non-2xx throws", false); }
catch (error) { assert("non-2xx throws EmailSendError", error instanceof EmailSendError); }

delete process.env.RESEND_API_KEY;
try { await sendEmail(input); assert("missing key throws", false); }
catch (error) { assert("missing key throws EmailSendError", error instanceof EmailSendError); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
