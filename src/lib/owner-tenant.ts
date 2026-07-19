import { db } from "@/lib/db";
import {
  DEFAULT_COMPANY_LOGO_KEY,
  type CompanyLogoKey,
} from "@/lib/company-logo";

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
};

type CompanyInfoRow = {
  tenant_name: string;
  contact_phone: string | null;
  contact_email: string | null;
  tax_id: string | null;
  address: string | null;
  logo_key: string;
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
        logo_key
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
  };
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
