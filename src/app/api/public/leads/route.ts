import { NextRequest, NextResponse, after } from "next/server";

import { db } from "@/lib/db";
import {
  buildLeadNotificationEmail,
  leadNotificationRecipients,
} from "@/lib/lead-notification";
import { getServiceAllowlist, insertLead, validateLeadSubmission } from "@/lib/leads";
import { createRateLimiter, getClientKey } from "@/lib/rate-limit";
import { sendEmail } from "@/lib/resend";
import { readStudioContent } from "@/lib/website-content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Public contact-form endpoint for the static agency site at krobteam.com
// (plan approved 2026-12-11). proxy.ts lets exactly this path through with
// no session, and only for POST -- see the comment there.
//
// Never log the request body, name, phone or brief: only error kinds and
// the new lead's id.

// 5 requests per IP per 15 minutes, counting every request (accepted or
// not) so a bot can't probe validation for free. In-memory: resets on
// container restart (same trade-off as login/signup, see rate-limit.ts).
const leadRateLimiter = createRateLimiter(15 * 60 * 1000, 5);

const ALLOWED_ORIGIN = "https://krobteam.com";
const MAX_BODY_BYTES = 16 * 1024;

async function currentServiceAllowlist(): Promise<string[]> {
  try {
    const { payload } = await readStudioContent();
    return getServiceAllowlist(payload.studio);
  } catch {
    // content.js unreadable: fall back to the site's built-in groups rather
    // than refusing the lead.
    console.error("[public/leads] content.js unreadable, using default service allowlist");
    return getServiceAllowlist({});
  }
}

export async function POST(request: NextRequest) {
  const clientKey = getClientKey(request);
  const limit = leadRateLimiter.check(clientKey);
  leadRateLimiter.record(clientKey);

  if (!limit.allowed) {
    return NextResponse.json(
      { error: "too_many_requests" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds ?? 900) } },
    );
  }

  // Spam reduction only (a non-browser client can send any Origin), not a
  // security boundary.
  const origin = request.headers.get("origin");
  if (origin && origin !== ALLOWED_ORIGIN) {
    return NextResponse.json({ error: "forbidden_origin" }, { status: 403 });
  }

  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "unsupported_media_type", field: "body" }, { status: 400 });
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_json", field: "body" }, { status: 400 });
  }

  const result = validateLeadSubmission(body, await currentServiceAllowlist());

  if (!result.ok) {
    return NextResponse.json({ error: result.error, field: result.field }, { status: 400 });
  }

  if (result.honeypot) {
    // Same response a real submission gets, so a bot learns nothing.
    return NextResponse.json({ ok: true }, { status: 201 });
  }

  let leadId: number;

  try {
    leadId = await insertLead(db, result.lead);
  } catch (error) {
    console.error(
      "[public/leads] insert failed:",
      error instanceof Error ? error.name : "unknown error",
    );
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }

  // The lead is already saved. Logs carry only the lead id and Resend's
  // message id -- never a recipient, name, phone or brief.
  const lead = result.lead;
  after(async () => {
    try {
      const { to, cc } = leadNotificationRecipients(process.env.ALERT_EMAIL_TO);
      const { id: messageId } = await sendEmail({ to, cc, ...buildLeadNotificationEmail(lead) });
      console.log(
        `[public/leads] notification email sent for lead ${leadId} (resend id ${messageId ?? "unknown"})`,
      );
    } catch {
      console.error(`[public/leads] notification email failed for lead ${leadId}`);
    }
  });

  return NextResponse.json({ ok: true }, { status: 201 });
}
