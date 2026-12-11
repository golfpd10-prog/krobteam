// Client-safe constants for the agency site's admin-editable fields
// (/dashboard/website), derived from docs/website-editable-fields.json --
// the spec that ships alongside the static site.js/refresh.js that actually
// read these fields. No node:* imports here: WebsiteContentForm.tsx (a
// client component) imports this file too, and website-content.ts (server)
// validates against the same numbers so the form's maxLength attributes and
// the server's limits can never drift apart.
import manifest from "../../docs/website-editable-fields.json" with { type: "json" };

export type SiteTextField = {
  key: string;
  label: string;
  default: string;
  maxLength: number;
};

export const SITE_TEXT_FIELDS: readonly SiteTextField[] =
  manifest.texts.fields;

export const SITE_TEXT_FIELD_BY_KEY: ReadonlyMap<string, SiteTextField> =
  new Map(SITE_TEXT_FIELDS.map((field) => [field.key, field]));

// Numbers below transcribe the manifest's free-text "type" strings
// (e.g. "array ยาวไม่เกิน 4 ของ {value: string<=20, label: string<=60}"),
// which aren't machine-readable -- keep in sync if the manifest changes.
export const STATS_MAX_ITEMS = 4;
export const STAT_LIMITS = { value: 20, label: 60 } as const;

export const RESULTS_MAX_ITEMS = 6;
export const RESULT_TEXT_LIMITS = {
  label: 60,
  highlight: 20,
  highlightLabel: 60,
  beforeTitle: 60,
  beforeValue: 30,
  beforeNote: 120,
  afterTitle: 60,
  afterValue: 30,
  afterNote: 120,
  summary: 200,
} as const;
export type ResultTextField = keyof typeof RESULT_TEXT_LIMITS;

export const PROCESS_MIN_ITEMS = 3;
export const PROCESS_MAX_ITEMS = 6;
export const PROCESS_LIMITS = { title: 60, detail: 160 } as const;

export const SERVICE_GROUPS_MIN_ITEMS = 1;
export const SERVICE_GROUPS_MAX_ITEMS = 6;
export const SERVICE_GROUP_LIMITS = { label: 40, keywords: 300 } as const;

// Shown/used only by the admin form -- never written to content.js unless
// the admin saves. Values transcribe what the static site renders when the
// matching content.js field is empty (site/index.html #results,
// site.js defaultServiceGroups, refresh.js statsStrip()).

export type LegacyResultCase = {
  label: string;
  highlight: string;
  highlightLabel: string;
  beforeTitle: string;
  beforeValue: string;
  beforeNote: string;
  afterTitle: string;
  afterValue: string;
  afterNote: string;
  beforeBar: number;
  summary: string;
  proofImage: string;
};

export const LEGACY_RESULT_CASES: readonly LegacyResultCase[] = [
  {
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
  },
  {
    label: "เคสลูกค้า 2",
    highlight: "+84%",
    highlightLabel: "ยอดขายเฉลี่ยต่อเดือน",
    beforeTitle: "ก่อน · พ.ค.–ธ.ค. 2023",
    beforeValue: "฿26.2 ล้าน",
    beforeNote: "เฉลี่ย ฿3.28 ล้าน/เดือน · 80,897 คำสั่งซื้อ",
    afterTitle: "หลัง · ปี 2024 ทั้งปี",
    afterValue: "฿72.2 ล้าน",
    afterNote: "เฉลี่ย ฿6.02 ล้าน/เดือน · 224,078 คำสั่งซื้อ",
    beforeBar: 54,
    summary: "ปี 2024 ปิดยอดได้ ฿72.2 ล้าน คำสั่งซื้อต่อเดือนเพิ่มขึ้น 85%",
    proofImage: "/site/assets/result-case2.jpg",
  },
];

export const DEFAULT_SERVICE_GROUP_LABELS: readonly string[] = [
  "วางแผนและอบรม",
  "เว็บไซต์และจัดส่งสินค้า",
  "ดูแลช่องทางและโฆษณา",
  "ผลิตสื่อและจัดกิจกรรม",
];

export const DEFAULT_PROCESS_TITLES: readonly string[] = [
  "ฟังโจทย์และวิเคราะห์",
  "วางกลยุทธ์และแผนงาน",
  "ผลิตและลงมือทำ",
  "วัดผลและปรับแผน",
];

export const STAT_AUTO_LABELS: readonly string[] = [
  "แบรนด์ที่ไว้ใจเรา",
  "กลุ่มธุรกิจที่เคยทำ",
  "ผลงานวิดีโอบนเว็บนี้",
  "บริการครบในทีมเดียว",
];
