// Agency-site contact-form leads (plan approved 2026-12-11): validation,
// the service allowlist, and every SQL query, for POST /api/public/leads
// and the admin-only /dashboard/leads.
//
// Deliberately NO Next.js imports and no `@/` aliases (same rule as
// website-content.ts): every query takes the pg executor as a parameter,
// so scripts/tests/leads-tests.mjs runs this exact module under plain
// Node against a throwaway test database instead of a hand-copied mirror.

// ---- Types ---------------------------------------------------------------

export const LEAD_STATUSES = ["new", "contacted", "quoted", "won", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export type LeadInput = {
  name: string;
  phone: string;
  businessType: string | null;
  services: string[];
  brief: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  referrer: string | null;
  landingPage: string | null;
};

export type Lead = LeadInput & {
  id: number;
  status: LeadStatus;
  notes: string | null;
  consentAt: string;
  createdAt: string;
  updatedAt: string;
};

export type Queryable = {
  query: (
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
};

export const LEAD_LIMITS = {
  name: 120,
  phoneChars: 32,
  phoneDigitsMin: 9,
  phoneDigitsMax: 15,
  businessType: 120,
  brief: 1200,
  utm: 100,
  url: 500,
  notes: 5000,
  services: 10,
} as const;

export const LEAD_PAGE_SIZE = 50;

// ---- Service allowlist ---------------------------------------------------
//
// Mirrors site.js exactly: the form's checkboxes are the admin's
// studio.serviceGroups labels (trimmed, empty labels skipped) or, when
// there are none, the 4 built-in groups -- plus the "undecided" choice,
// texts["form.undecided"] or its default. A submitted value outside this
// list is silently dropped, never a 400 (owner decision 2026-12-15): a
// visitor whose cached page still shows an old label must not lose the
// whole lead over it.

export const DEFAULT_SERVICE_GROUP_LABELS = [
  "วางแผนและอบรม",
  "เว็บไซต์และจัดส่งสินค้า",
  "ดูแลช่องทางและโฆษณา",
  "ผลิตสื่อและจัดกิจกรรม",
] as const;
export const DEFAULT_UNDECIDED_CHOICE = "ยังไม่แน่ใจ อยากปรึกษาก่อน";

export function getServiceAllowlist(studio: unknown): string[] {
  const record =
    typeof studio === "object" && studio !== null
      ? (studio as Record<string, unknown>)
      : {};

  const customLabels = (Array.isArray(record.serviceGroups) ? record.serviceGroups : [])
    .map((group) =>
      typeof group === "object" &&
      group !== null &&
      typeof (group as Record<string, unknown>).label === "string"
        ? ((group as Record<string, unknown>).label as string).trim()
        : "",
    )
    .filter(Boolean);

  const texts =
    typeof record.texts === "object" && record.texts !== null
      ? (record.texts as Record<string, unknown>)
      : {};
  const undecidedRaw = texts["form.undecided"];
  const undecided =
    (typeof undecidedRaw === "string" && undecidedRaw.trim()) ||
    DEFAULT_UNDECIDED_CHOICE;

  const labels = customLabels.length > 0 ? customLabels : [...DEFAULT_SERVICE_GROUP_LABELS];

  return [...new Set([...labels, undecided])];
}

// ---- Public submission validation ----------------------------------------

export type LeadValidationResult =
  | { ok: true; honeypot: true }
  | { ok: true; honeypot: false; lead: LeadInput }
  | { ok: false; field: string; error: string };

const PHONE_ALLOWED_CHARS = /^[0-9+()\-\s]+$/;

function optionalTrimmed(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== "string") {
    return undefined; // wrong type -- caller turns this into a 400
  }

  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

// Attribution isn't typed by the visitor, so a bad value is dropped (null)
// rather than costing the lead: too long, wrong type, or -- for URLs --
// anything that isn't plain http(s).
function attributionText(value: unknown, maxLength: number): string | null {
  const trimmed = optionalTrimmed(value);
  return trimmed && trimmed.length <= maxLength ? trimmed : null;
}

function attributionUrl(value: unknown): string | null {
  const trimmed = attributionText(value, LEAD_LIMITS.url);

  if (!trimmed) {
    return null;
  }

  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

export function validateLeadSubmission(
  input: unknown,
  serviceAllowlist: readonly string[],
): LeadValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, field: "body", error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" };
  }

  const body = input as Record<string, unknown>;

  // Honeypot: a field real visitors never see. Any value => pretend success
  // so the bot gets no signal, and store nothing.
  if (typeof body.website === "string" ? body.website.trim() !== "" : body.website != null) {
    return { ok: true, honeypot: true };
  }

  const name = optionalTrimmed(body.name);
  if (!name) {
    return { ok: false, field: "name", error: "กรุณากรอกชื่อ" };
  }
  if (name.length > LEAD_LIMITS.name) {
    return { ok: false, field: "name", error: `ชื่อยาวเกิน ${LEAD_LIMITS.name} ตัวอักษร` };
  }

  const phone = optionalTrimmed(body.phone);
  const phoneDigits = phone?.replace(/\D/g, "").length ?? 0;
  if (
    !phone ||
    phone.length > LEAD_LIMITS.phoneChars ||
    !PHONE_ALLOWED_CHARS.test(phone) ||
    phoneDigits < LEAD_LIMITS.phoneDigitsMin ||
    phoneDigits > LEAD_LIMITS.phoneDigitsMax
  ) {
    return { ok: false, field: "phone", error: "เบอร์โทรศัพท์ไม่ถูกต้อง" };
  }

  const businessType = optionalTrimmed(body.business);
  if (businessType === undefined) {
    return { ok: false, field: "business", error: "ประเภทธุรกิจต้องเป็นข้อความ" };
  }
  if (businessType && businessType.length > LEAD_LIMITS.businessType) {
    return { ok: false, field: "business", error: `ประเภทธุรกิจยาวเกิน ${LEAD_LIMITS.businessType} ตัวอักษร` };
  }

  const brief = optionalTrimmed(body.brief);
  if (brief === undefined) {
    return { ok: false, field: "brief", error: "โจทย์ต้องเป็นข้อความ" };
  }
  if (brief && brief.length > LEAD_LIMITS.brief) {
    return { ok: false, field: "brief", error: `โจทย์ยาวเกิน ${LEAD_LIMITS.brief} ตัวอักษร` };
  }

  if (body.services !== undefined && body.services !== null && !Array.isArray(body.services)) {
    return { ok: false, field: "services", error: "บริการที่สนใจต้องเป็นรายการ" };
  }
  const allowed = new Set(serviceAllowlist);
  const services = [
    ...new Set(
      (Array.isArray(body.services) ? body.services : [])
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter((value) => allowed.has(value)),
    ),
  ].slice(0, LEAD_LIMITS.services);

  if (body.consent !== true) {
    return { ok: false, field: "consent", error: "กรุณายินยอมให้ติดต่อกลับ" };
  }

  return {
    ok: true,
    honeypot: false,
    lead: {
      name,
      phone,
      businessType,
      services,
      brief,
      utmSource: attributionText(body.utm_source, LEAD_LIMITS.utm),
      utmMedium: attributionText(body.utm_medium, LEAD_LIMITS.utm),
      utmCampaign: attributionText(body.utm_campaign, LEAD_LIMITS.utm),
      referrer: attributionUrl(body.referrer),
      landingPage: attributionUrl(body.landing_page),
    },
  };
}

// ---- Admin update validation ---------------------------------------------

export type LeadUpdate = { status?: LeadStatus; notes?: string | null };

export function validateLeadUpdate(
  input: unknown,
): { ok: true; update: LeadUpdate } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" };
  }

  const body = input as Record<string, unknown>;
  const update: LeadUpdate = {};

  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !(LEAD_STATUSES as readonly string[]).includes(body.status)) {
      return { ok: false, error: "สถานะไม่ถูกต้อง" };
    }
    update.status = body.status as LeadStatus;
  }

  if (body.notes !== undefined) {
    if (body.notes !== null && typeof body.notes !== "string") {
      return { ok: false, error: "โน้ตต้องเป็นข้อความ" };
    }
    const notes = typeof body.notes === "string" ? body.notes.trim() : "";
    if (notes.length > LEAD_LIMITS.notes) {
      return { ok: false, error: `โน้ตยาวเกิน ${LEAD_LIMITS.notes} ตัวอักษร` };
    }
    update.notes = notes === "" ? null : notes;
  }

  if (update.status === undefined && update.notes === undefined) {
    return { ok: false, error: "ไม่มีข้อมูลที่จะแก้ไข" };
  }

  return { ok: true, update };
}

export function parseLeadId(value: string): number | null {
  if (!/^[1-9][0-9]{0,15}$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

// ---- Queries -------------------------------------------------------------

const LEAD_COLUMNS = `
  id, name, phone, business_type, services, brief, utm_source, utm_medium,
  utm_campaign, referrer, landing_page, status, notes, consent_at,
  created_at, updated_at
`;

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function rowToLead(row: Record<string, unknown>): Lead {
  return {
    id: Number(row.id),
    name: row.name as string,
    phone: row.phone as string,
    businessType: (row.business_type as string | null) ?? null,
    services: (row.services as string[] | null) ?? [],
    brief: (row.brief as string | null) ?? null,
    utmSource: (row.utm_source as string | null) ?? null,
    utmMedium: (row.utm_medium as string | null) ?? null,
    utmCampaign: (row.utm_campaign as string | null) ?? null,
    referrer: (row.referrer as string | null) ?? null,
    landingPage: (row.landing_page as string | null) ?? null,
    status: row.status as LeadStatus,
    notes: (row.notes as string | null) ?? null,
    consentAt: toIso(row.consent_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export async function insertLead(db: Queryable, lead: LeadInput): Promise<number> {
  const result = await db.query(
    `
      INSERT INTO leads (
        name, phone, business_type, services, brief, consent_given, consent_at,
        utm_source, utm_medium, utm_campaign, referrer, landing_page
      )
      VALUES ($1, $2, $3, $4, $5, TRUE, now(), $6, $7, $8, $9, $10)
      RETURNING id;
    `,
    [
      lead.name,
      lead.phone,
      lead.businessType,
      lead.services,
      lead.brief,
      lead.utmSource,
      lead.utmMedium,
      lead.utmCampaign,
      lead.referrer,
      lead.landingPage,
    ],
  );

  return Number(result.rows[0].id);
}

export type LeadStatusCounts = Record<LeadStatus, number>;

export async function countLeadsByStatus(db: Queryable): Promise<LeadStatusCounts> {
  const result = await db.query(
    `SELECT status, count(*)::int AS count FROM leads GROUP BY status;`,
  );
  const counts = Object.fromEntries(LEAD_STATUSES.map((status) => [status, 0])) as LeadStatusCounts;

  for (const row of result.rows) {
    if ((LEAD_STATUSES as readonly string[]).includes(row.status as string)) {
      counts[row.status as LeadStatus] = Number(row.count);
    }
  }

  return counts;
}

export async function countNewLeads(db: Queryable): Promise<number> {
  const result = await db.query(`SELECT count(*)::int AS count FROM leads WHERE status = 'new';`);
  return Number(result.rows[0]?.count ?? 0);
}

export async function listLeads(
  db: Queryable,
  options: { status: LeadStatus | null; page: number },
): Promise<{ leads: Lead[]; total: number; page: number; pageSize: number }> {
  const page = Number.isSafeInteger(options.page) && options.page > 0 ? options.page : 1;
  const where = options.status ? `WHERE status = $1` : "";
  const params: unknown[] = options.status ? [options.status] : [];

  const totalResult = await db.query(`SELECT count(*)::int AS count FROM leads ${where};`, params);
  const rows = await db.query(
    `
      SELECT ${LEAD_COLUMNS} FROM leads ${where}
      ORDER BY created_at DESC, id DESC
      LIMIT ${LEAD_PAGE_SIZE} OFFSET ${(page - 1) * LEAD_PAGE_SIZE};
    `,
    params,
  );

  return {
    leads: rows.rows.map(rowToLead),
    total: Number(totalResult.rows[0]?.count ?? 0),
    page,
    pageSize: LEAD_PAGE_SIZE,
  };
}

export async function updateLead(
  db: Queryable,
  id: number,
  update: LeadUpdate,
): Promise<Lead | null> {
  const sets: string[] = [];
  const params: unknown[] = [];

  if (update.status !== undefined) {
    params.push(update.status);
    sets.push(`status = $${params.length}`);
  }
  if (update.notes !== undefined) {
    params.push(update.notes);
    sets.push(`notes = $${params.length}`);
  }

  params.push(id);
  const result = await db.query(
    `
      UPDATE leads SET ${sets.join(", ")}, updated_at = now()
      WHERE id = $${params.length}
      RETURNING ${LEAD_COLUMNS};
    `,
    params,
  );

  return result.rows[0] ? rowToLead(result.rows[0]) : null;
}

export async function deleteLead(db: Queryable, id: number): Promise<boolean> {
  const result = await db.query(`DELETE FROM leads WHERE id = $1;`, [id]);
  return (result.rowCount ?? 0) > 0;
}

// ---- Retention purge (2026-12-16) -----------------------------------------
//
// /privacy: kept no longer than 2 years from the last contact unless the
// person became a customer. "Last contact" = updated_at (bumped on every
// status/notes change); "customer" = status 'won', which is never purged.
// asOf is only for tests -- production always passes nothing (DB now()).
export const LEAD_RETENTION_INTERVAL = "2 years";

export async function purgeExpiredLeads(
  db: Queryable,
  asOf?: Date,
): Promise<{ deleted: number; cutoff: string }> {
  const result = await db.query(
    `
      WITH c AS (
        SELECT COALESCE($1::timestamptz, now()) - $2::interval AS cutoff
      ), d AS (
        DELETE FROM leads USING c
        WHERE leads.updated_at < c.cutoff AND leads.status <> 'won'
        RETURNING leads.id
      )
      SELECT (SELECT count(*) FROM d)::int AS deleted, (SELECT cutoff FROM c) AS cutoff;
    `,
    [asOf ?? null, LEAD_RETENTION_INTERVAL],
  );

  const row = result.rows[0] ?? {};
  const cutoff = row.cutoff instanceof Date ? row.cutoff.toISOString() : String(row.cutoff);

  return { deleted: Number(row.deleted ?? 0), cutoff };
}
