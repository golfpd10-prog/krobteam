// New-lead email for the agency-site contact form (plan approved
// 2026-12-11; recipients per owner 2026-12-15: ALERT_EMAIL_TO, cc
// contact@krobteam.com). Called from POST /api/public/leads inside after(),
// so it never delays the visitor and never affects whether the lead was
// saved -- the row is already committed before this runs.
//
// The email carries the name, services and source only: no phone number
// and no brief (those stay in the admin page). Every value is HTML-escaped.
import type { LeadInput } from "./leads";

export const LEAD_NOTIFICATION_CC = "contact@krobteam.com";
const LEADS_DASHBOARD_URL = "https://krobteam.com/dashboard/leads";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function leadNotificationRecipients(
  alertEmailTo: string | undefined,
): { to: string; cc: string[] } {
  const to = alertEmailTo?.trim() || LEAD_NOTIFICATION_CC;
  const cc = to.toLowerCase() === LEAD_NOTIFICATION_CC ? [] : [LEAD_NOTIFICATION_CC];
  return { to, cc };
}

export function leadSourceText(lead: LeadInput): string {
  const utm = [
    lead.utmSource && `source=${lead.utmSource}`,
    lead.utmMedium && `medium=${lead.utmMedium}`,
    lead.utmCampaign && `campaign=${lead.utmCampaign}`,
  ].filter(Boolean);

  if (utm.length > 0) {
    return `UTM: ${utm.join(", ")}`;
  }

  return lead.referrer ? `มาจาก ${lead.referrer}` : "เข้าเว็บโดยตรง";
}

export function buildLeadNotificationEmail(lead: LeadInput): {
  subject: string;
  html: string;
} {
  // Subject is a header: strip control characters (CR/LF etc.) defensively.
  const subjectName = lead.name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  const services = lead.services.length > 0 ? lead.services.join(", ") : "ไม่ได้เลือก";

  const row = (label: string, value: string) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#64748b">${label}</td><td style="padding:4px 0">${escapeHtml(value)}</td></tr>`;

  return {
    subject: `Lead ใหม่: ${subjectName}`,
    html: [
      `<p>มีผู้สนใจส่งฟอร์มติดต่อจากเว็บ krobteam.com</p>`,
      `<table style="border-collapse:collapse;font-size:14px">`,
      row("ชื่อ", lead.name),
      lead.businessType ? row("ประเภทธุรกิจ", lead.businessType) : "",
      row("บริการที่สนใจ", services),
      row("แหล่งที่มา", leadSourceText(lead)),
      `</table>`,
      `<p><a href="${LEADS_DASHBOARD_URL}">เปิดหน้าผู้สนใจเพื่อดูเบอร์และโจทย์</a></p>`,
    ].join(""),
  };
}
