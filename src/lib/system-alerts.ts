import { sendEmail } from "@/lib/resend";

// Generic "something a human needs to know about broke" channel, built on
// resend.ts (already wired for signup email verification -- no new
// dependency added). First caller is refresh-tiktok-shop-token/route.ts;
// meant to be reused by any future cron-shaped failure that needs a human
// alerted, not TikTok Shop-specific despite the name of that first caller.
//
// Deliberately swallows every failure itself (never throws) -- an alert
// channel that can break the thing it's alerting about (here: the refresh
// cron route) would be worse than no alert at all. Logs failures via
// console.error so they still show up in the cron's own log file.
export async function sendSystemAlertEmail(input: {
  subject: string;
  html: string;
}): Promise<void> {
  const to = process.env.ALERT_EMAIL_TO?.trim();

  if (!to) {
    console.error(
      `sendSystemAlertEmail: ALERT_EMAIL_TO is not configured, skipping alert "${input.subject}"`,
    );
    return;
  }

  try {
    await sendEmail({ to, subject: input.subject, html: input.html });
  } catch (error) {
    console.error("sendSystemAlertEmail: failed to send alert email:", error);
  }
}

const LINE_PUSH_MESSAGE_URL = "https://api.line.me/v2/bot/message/push";

// Second alert channel, same "never throws" contract as
// sendSystemAlertEmail above -- a push-message failure here must never
// break the caller's actual job (e.g. the refresh cron). LINE's Messaging
// API push endpoint takes plain text (no HTML), capped at 5000 chars per
// message -- not enforced here since every caller today is a short
// status line, not user-supplied content.
export async function sendSystemAlertLine(input: {
  text: string;
}): Promise<void> {
  const accessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  const userId = process.env.ALERT_LINE_USER_ID?.trim();

  if (!accessToken || !userId) {
    console.error(
      `sendSystemAlertLine: LINE_CHANNEL_ACCESS_TOKEN/ALERT_LINE_USER_ID not configured, skipping alert "${input.text.slice(0, 60)}"`,
    );
    return;
  }

  try {
    const response = await fetch(LINE_PUSH_MESSAGE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: userId,
        messages: [{ type: "text", text: input.text }],
      }),
    });

    if (!response.ok) {
      // LINE's error body can include request-diagnostic detail -- read
      // it for our own log, but never let the access token itself reach
      // one (it isn't in this response body, only in the request header
      // above, so nothing to redact here).
      const bodyText = await response.text().catch(() => "");

      throw new Error(`LINE push API returned ${response.status}: ${bodyText}`);
    }
  } catch (error) {
    console.error("sendSystemAlertLine: failed to send LINE alert:", error);
  }
}
