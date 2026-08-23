import { db } from "@/lib/db";
import type { BrandIdentity, BrandTone } from "@/lib/brand-identity-types";
import {
  DEFAULT_COMPANY_LOGO_KEY,
  type CompanyLogoKey,
} from "@/lib/company-logo";
import { parseEnabledModules, type ModuleId } from "@/lib/module-access";

export async function getTenantName(
  tenantId: number,
): Promise<string | null> {
  const result = await db.query<{ tenant_name: string }>(
    `SELECT tenant_name FROM tenants WHERE id = $1 LIMIT 1;`,
    [tenantId],
  );

  return result.rows[0]?.tenant_name ?? null;
}

export type CompanyInfo = {
  tenantName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  taxId: string | null;
  address: string | null;
  logoKey: CompanyLogoKey;
  // Set once the Owner uploads a real logo/signature/stamp image from
  // their computer (see /api/app/company/assets) -- logoUrl takes
  // precedence over logoKey's emoji/color swatch wherever the logo
  // renders. Null until the Owner uploads one.
  logoUrl: string | null;
  signatureUrl: string | null;
  stampUrl: string | null;
  // null = unrestricted, sees every sidebar item (every tenant today) --
  // see module-access.ts's own comment for the full contract.
  enabledModules: ModuleId[] | null;
  // Drives OwnerSidebar's plan-based nav filter (src/lib/plan-access.ts's
  // planShowsModuleInSidebar) -- independent of, and stacking with,
  // enabledModules above.
  plan: string;
};

type CompanyInfoRow = {
  tenant_name: string;
  contact_phone: string | null;
  contact_email: string | null;
  tax_id: string | null;
  address: string | null;
  logo_key: string;
  logo_url: string | null;
  signature_url: string | null;
  stamp_url: string | null;
  enabled_modules: string[] | null;
  plan: string;
};

export async function getCompanyInfo(
  tenantId: number,
): Promise<CompanyInfo | null> {
  const result = await db.query<CompanyInfoRow>(
    `
      SELECT
        tenant_name,
        contact_phone,
        contact_email,
        tax_id,
        address,
        logo_key,
        logo_url,
        signature_url,
        stamp_url,
        enabled_modules,
        plan
      FROM tenants
      WHERE id = $1
      LIMIT 1;
    `,
    [tenantId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  return {
    tenantName: row.tenant_name,
    contactPhone: row.contact_phone,
    contactEmail: row.contact_email,
    taxId: row.tax_id,
    address: row.address,
    logoKey:
      (row.logo_key as CompanyLogoKey) ?? DEFAULT_COMPANY_LOGO_KEY,
    logoUrl: row.logo_url,
    signatureUrl: row.signature_url,
    stampUrl: row.stamp_url,
    enabledModules: parseEnabledModules(row.enabled_modules),
    plan: row.plan,
  };
}

export type CompanyAssetKind = "logo" | "signature" | "stamp";

const COMPANY_ASSET_COLUMNS: Record<CompanyAssetKind, string> = {
  logo: "logo_url",
  signature: "signature_url",
  stamp: "stamp_url",
};

/**
 * Persists (or clears, when url is null) one uploaded company asset image
 * -- separate from saveCompanyInfo below since the upload happens
 * immediately on file selection (see CompanyInfoForm), independent of the
 * rest of the "ข้อมูลบริษัท" form's own save button.
 */
export async function saveCompanyAssetUrl(
  tenantId: number,
  kind: CompanyAssetKind,
  url: string | null,
): Promise<void> {
  const column = COMPANY_ASSET_COLUMNS[kind];

  await db.query(
    `
      UPDATE tenants
      SET ${column} = $2, updated_at = NOW()
      WHERE id = $1;
    `,
    [tenantId, url],
  );
}

export type SaveCompanyInfoInput = {
  tenantName: string;
  contactPhone: string | null;
  contactEmail: string | null;
  taxId: string | null;
  address: string | null;
  logoKey: CompanyLogoKey;
};

export async function saveCompanyInfo(
  tenantId: number,
  input: SaveCompanyInfoInput,
): Promise<void> {
  await db.query(
    `
      UPDATE tenants
      SET
        tenant_name = $2,
        contact_phone = $3,
        contact_email = $4,
        tax_id = $5,
        address = $6,
        logo_key = $7,
        updated_at = NOW()
      WHERE id = $1;
    `,
    [
      tenantId,
      input.tenantName,
      input.contactPhone,
      input.contactEmail,
      input.taxId,
      input.address,
      input.logoKey,
    ],
  );
}

type BrandIdentityRow = {
  tone_of_voice: string | null;
  target_audience: string | null;
  brand_keywords: string[];
};

export async function getBrandIdentity(
  tenantId: number,
): Promise<BrandIdentity | null> {
  const result = await db.query<BrandIdentityRow>(
    `SELECT tone_of_voice, target_audience, brand_keywords FROM tenants WHERE id = $1 LIMIT 1;`,
    [tenantId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  return {
    toneOfVoice: row.tone_of_voice as BrandTone | null,
    targetAudience: row.target_audience,
    brandKeywords: row.brand_keywords,
  };
}

/**
 * Auto-save, one call per field change -- see BrandIdentityTab.tsx, which
 * has no manual save button (per Owner's exact P1-5 spec). Each field is
 * COALESCEd against its own "don't touch this column" sentinel (undefined
 * passed through as null-equivalent isn't safe here since null is itself a
 * valid value to persist -- e.g. clearing targetAudience), so the route
 * only ever sends the one field that actually changed.
 */
export async function saveBrandIdentity(
  tenantId: number,
  input: Partial<BrandIdentity>,
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [tenantId];

  if ("toneOfVoice" in input) {
    params.push(input.toneOfVoice);
    sets.push(`tone_of_voice = $${params.length}`);
  }

  if ("targetAudience" in input) {
    params.push(input.targetAudience);
    sets.push(`target_audience = $${params.length}`);
  }

  if ("brandKeywords" in input) {
    params.push(input.brandKeywords);
    sets.push(`brand_keywords = $${params.length}`);
  }

  if (sets.length === 0) {
    return;
  }

  sets.push("updated_at = NOW()");

  await db.query(
    `UPDATE tenants SET ${sets.join(", ")} WHERE id = $1;`,
    params,
  );
}
