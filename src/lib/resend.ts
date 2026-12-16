// Thin wrapper over Resend's REST API (https://resend.com/docs/api-reference/emails/send-email)
// -- no SDK dependency needed for a single POST endpoint. RESEND_API_KEY
// must never be logged; only the boolean success/failure is surfaced.

const RESEND_API_URL = "https://api.resend.com/emails";
// krobteam.com is verified (DKIM/SPF) in Resend -- send-only address, no
// real mailbox needed. onboarding@resend.dev (Resend's sandbox sender)
// always restricts delivery to the account owner's own email regardless of
// any other domain's verification status, so it can never be used for real
// customer-facing signup emails.
const DEFAULT_FROM = "KrobTeam <noreply@krobteam.com>";

export class EmailSendError extends Error {}

export async function sendEmail(input: {
  to: string;
  // Optional, added for lead notifications (2026-12-15); every earlier
  // caller sends to a single recipient and is unaffected.
  cc?: string[];
  subject: string;
  html: string;
}): Promise<{ id: string | null }> {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    throw new EmailSendError("RESEND_API_KEY is not configured");
  }

  const from = process.env.RESEND_FROM_EMAIL?.trim() || DEFAULT_FROM;

  const response = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      ...(input.cc && input.cc.length > 0 ? { cc: input.cc } : {}),
      subject: input.subject,
      html: input.html,
    }),
  });

  if (!response.ok) {
    // Resend's error body can include account/config details -- read it for
    // our own error message, but never let the API key itself reach a log.
    const bodyText = await response.text().catch(() => "");

    throw new EmailSendError(
      `Resend API returned ${response.status}: ${bodyText}`,
    );
  }

  // Resend answers { id: "<uuid>" } on success. The id is safe to log (it
  // holds no recipient or content) and lets a send be traced in Resend's
  // dashboard; callers that don't need it simply ignore the return value.
  const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" && /^[A-Za-z0-9-]{1,100}$/.test(body.id) ? body.id : null;

  return { id };
}
