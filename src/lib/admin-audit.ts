// Admin audit log (table admin_audit_log, migration 20261216). Pure module:
// no "@/..." imports and no Next.js imports, so scripts/tests can load it
// straight from Node with --experimental-strip-types (same as leads.ts).
//
// detail must never carry customer PII. Each action has a fixed allowlist of
// detail keys and every value must be a short primitive; anything else is
// dropped before the row is written, so a careless caller cannot leak a
// lead's name, phone, brief or notes into the log.

export type AuditQueryable = {
  query: (
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
};

export const AUDIT_DETAIL_KEYS = {
  "website.save": ["version", "previousVersion", "backup"],
  "website.restore": ["restoredFrom", "version", "previousVersion", "backup"],
  "website.upload": ["kind", "url"],
  "lead.status": ["leadId", "from", "to"],
  "lead.notes": ["leadId", "length"],
  "lead.delete": ["leadId"],
  "leads.purge": ["deleted", "cutoff"],
} as const;

export type AuditAction = keyof typeof AUDIT_DETAIL_KEYS;
export const AUDIT_ACTIONS = Object.keys(AUDIT_DETAIL_KEYS) as AuditAction[];
export const WEBSITE_AUDIT_ACTIONS: AuditAction[] = [
  "website.save",
  "website.restore",
  "website.upload",
];

export type AuditDetailValue = string | number | boolean | null;
export type AuditDetail = Record<string, AuditDetailValue>;

const MAX_DETAIL_STRING = 200;
const MAX_TARGET = 200;
export const AUDIT_PAGE_SIZE = 20;

export function isAuditAction(value: unknown): value is AuditAction {
  return typeof value === "string" && Object.hasOwn(AUDIT_DETAIL_KEYS, value);
}

export function sanitizeAuditDetail(action: AuditAction, detail: unknown): AuditDetail {
  const allowed: readonly string[] = AUDIT_DETAIL_KEYS[action];
  const clean: AuditDetail = {};

  if (typeof detail !== "object" || detail === null || Array.isArray(detail)) {
    return clean;
  }

  for (const [key, value] of Object.entries(detail)) {
    if (!allowed.includes(key)) continue;

    if (typeof value === "string") {
      clean[key] = value.slice(0, MAX_DETAIL_STRING);
    } else if (typeof value === "number" && Number.isFinite(value)) {
      clean[key] = value;
    } else if (typeof value === "boolean" || value === null) {
      clean[key] = value;
    }
  }

  return clean;
}

export type AuditEntryInput = {
  userId: number | null;
  action: AuditAction;
  target?: string | null;
  detail?: Record<string, unknown>;
};

// Inserts one row. Throws on a DB error -- callers that must not fail the
// user's action over a lost audit row use recordAuditSafely() instead.
export async function insertAuditEntry(db: AuditQueryable, entry: AuditEntryInput): Promise<number> {
  if (!isAuditAction(entry.action)) {
    throw new Error(`Unknown audit action: ${String(entry.action)}`);
  }

  const target =
    typeof entry.target === "string" && entry.target.length > 0
      ? entry.target.slice(0, MAX_TARGET)
      : null;

  const result = await db.query(
    `INSERT INTO admin_audit_log (user_id, action, target, detail)
     VALUES ($1, $2, $3, $4::jsonb)
     RETURNING id`,
    [
      entry.userId,
      entry.action,
      target,
      JSON.stringify(sanitizeAuditDetail(entry.action, entry.detail ?? {})),
    ],
  );

  return Number(result.rows[0]?.id);
}

// The change being audited (a file write, a lead update) has already
// happened by the time this runs, so a failed audit insert is logged --
// action name only -- and swallowed rather than turned into an error the
// admin would read as "your save failed".
export async function recordAuditSafely(db: AuditQueryable, entry: AuditEntryInput): Promise<void> {
  try {
    await insertAuditEntry(db, entry);
  } catch (error) {
    console.error(
      `[admin-audit] failed to record ${entry.action}`,
      error instanceof Error ? error.name : "unknown error",
    );
  }
}

export type AuditEntry = {
  id: number;
  action: AuditAction;
  target: string | null;
  detail: AuditDetail;
  createdAt: string;
  userId: number | null;
  userEmail: string | null;
};

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function rowToEntry(row: Record<string, unknown>): AuditEntry {
  return {
    id: Number(row.id),
    action: row.action as AuditAction,
    target: (row.target as string | null) ?? null,
    detail: (row.detail as AuditDetail | null) ?? {},
    createdAt: toIso(row.created_at),
    userId: row.user_id == null ? null : Number(row.user_id),
    userEmail: (row.user_email as string | null) ?? null,
  };
}

// Newest first. Returns one row more than asked for internally so the
// caller knows whether a "load more" page exists.
export async function listAuditEntries(
  db: AuditQueryable,
  options: { actions: AuditAction[]; page: number; pageSize?: number },
): Promise<{ entries: AuditEntry[]; hasMore: boolean }> {
  const pageSize = options.pageSize ?? AUDIT_PAGE_SIZE;
  const page = Math.max(1, Math.floor(options.page));
  const actions = options.actions.filter(isAuditAction);

  const result = await db.query(
    `SELECT a.id, a.action, a.target, a.detail, a.created_at, a.user_id,
            u.email AS user_email
       FROM admin_audit_log a
       LEFT JOIN users u ON u.id = a.user_id
      WHERE a.action = ANY($1::text[])
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $2 OFFSET $3`,
    [actions, pageSize + 1, (page - 1) * pageSize],
  );

  const rows = result.rows.map(rowToEntry);

  return { entries: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
}

export type ContentAuthor = { userEmail: string | null; at: string; action: AuditAction };

// For each content.js version hash, who produced it: the latest
// website.save / website.restore whose resulting version is that hash.
export async function findContentAuthors(
  db: AuditQueryable,
  versions: string[],
): Promise<Map<string, ContentAuthor>> {
  const authors = new Map<string, ContentAuthor>();
  const unique = [...new Set(versions.filter((v) => /^[0-9a-f]{64}$/.test(v)))];

  if (unique.length === 0) return authors;

  const result = await db.query(
    `SELECT DISTINCT ON (a.detail->>'version')
            a.detail->>'version' AS version, a.action, a.created_at, u.email AS user_email
       FROM admin_audit_log a
       LEFT JOIN users u ON u.id = a.user_id
      WHERE a.action IN ('website.save', 'website.restore')
        AND a.detail->>'version' = ANY($1::text[])
      ORDER BY a.detail->>'version', a.created_at DESC, a.id DESC`,
    [unique],
  );

  for (const row of result.rows) {
    authors.set(String(row.version), {
      userEmail: (row.user_email as string | null) ?? null,
      at: toIso(row.created_at),
      action: row.action as AuditAction,
    });
  }

  return authors;
}

// For each backup filename, the save/restore that created it (the backup is
// the snapshot taken just before that write).
export async function findBackupCreators(
  db: AuditQueryable,
  filenames: string[],
): Promise<Map<string, ContentAuthor>> {
  const creators = new Map<string, ContentAuthor>();

  if (filenames.length === 0) return creators;

  const result = await db.query(
    `SELECT a.detail->>'backup' AS backup, a.action, a.created_at, u.email AS user_email
       FROM admin_audit_log a
       LEFT JOIN users u ON u.id = a.user_id
      WHERE a.action IN ('website.save', 'website.restore')
        AND a.detail->>'backup' = ANY($1::text[])`,
    [filenames],
  );

  for (const row of result.rows) {
    creators.set(String(row.backup), {
      userEmail: (row.user_email as string | null) ?? null,
      at: toIso(row.created_at),
      action: row.action as AuditAction,
    });
  }

  return creators;
}
