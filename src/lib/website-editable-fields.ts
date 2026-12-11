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
