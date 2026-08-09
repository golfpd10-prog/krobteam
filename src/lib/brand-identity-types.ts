// Client-safe types/constants for Company's "ตัวตนแบรนด์" (Brand Identity)
// tab -- same split reasoning as commerce-types.ts/customer-types.ts: no
// `db` import here since Client Components (BrandIdentityTab.tsx) import
// from here directly.

export type BrandTone =
  | "warm_expert"
  | "friendly_bright"
  | "elegant_confident"
  | "fun_inspiring";

export const BRAND_TONE_VALUES: BrandTone[] = [
  "warm_expert",
  "friendly_bright",
  "elegant_confident",
  "fun_inspiring",
];

export const BRAND_TONE_LABEL: Record<BrandTone, string> = {
  warm_expert: "อบอุ่นและเป็นผู้เชี่ยวชาญ",
  friendly_bright: "สดใสและเป็นกันเอง",
  elegant_confident: "เรียบหรูและมั่นใจ",
  fun_inspiring: "สนุกและสร้างแรงบันดาลใจ",
};

export function isBrandTone(value: unknown): value is BrandTone {
  return (
    typeof value === "string" && BRAND_TONE_VALUES.includes(value as BrandTone)
  );
}

export type BrandIdentity = {
  toneOfVoice: BrandTone | null;
  targetAudience: string | null;
  brandKeywords: string[];
};

export const MAX_BRAND_KEYWORDS = 15;
export const MAX_KEYWORD_LENGTH = 30;
export const MAX_TARGET_AUDIENCE_LENGTH = 500;
