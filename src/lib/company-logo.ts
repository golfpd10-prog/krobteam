// The fixed emoji/color swatch fallback, matching
// docs/owner-mode-mockup-v3.html's logo picker exactly (same 4 options,
// same colors) -- used whenever the Owner hasn't uploaded a real logo
// image (see tenants.logo_url / CompanyInfo.logoUrl in owner-tenant.ts).
export type CompanyLogoKey = "coffee" | "leaf" | "paw" | "cake";

export type CompanyLogoOption = {
  key: CompanyLogoKey;
  emoji: string;
  color: string;
};

export const COMPANY_LOGO_OPTIONS: CompanyLogoOption[] = [
  { key: "coffee", emoji: "☕", color: "#1f9d6b" },
  { key: "leaf", emoji: "🌿", color: "#2a78d6" },
  { key: "paw", emoji: "🐾", color: "#e0812f" },
  { key: "cake", emoji: "🍰", color: "#9085e9" },
];

export const DEFAULT_COMPANY_LOGO_KEY: CompanyLogoKey = "coffee";

export function resolveCompanyLogo(
  key: string | null | undefined,
): CompanyLogoOption {
  return (
    COMPANY_LOGO_OPTIONS.find((option) => option.key === key) ??
    COMPANY_LOGO_OPTIONS[0]
  );
}

export function isCompanyLogoKey(
  value: unknown,
): value is CompanyLogoKey {
  return (
    typeof value === "string" &&
    COMPANY_LOGO_OPTIONS.some((option) => option.key === value)
  );
}
