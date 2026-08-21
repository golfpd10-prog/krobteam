import { OVERDUE_BLOCK_REASON } from "@/lib/agenda-cmo-manual-recovery";
import { db } from "@/lib/db";

// Agenda CMO auto-publish worker, Round 7 (2026-08-30): Morning Brief
// preview calculation -- read-only, no notification/outbox write of any
// kind. Nothing in this file sends anything; it exists to compute what a
// future Morning Brief WOULD say, for the Owner to see as a live preview
// today and for a future round's real dispatch to reuse tomorrow.

// Disclosed, reasoned fallback (per this round's own requirement: "ห้าม
// hardcode Asia/Bangkok ยกเว้น fallback ที่มีเหตุผลและมี test") -- only used
// if tenants.timezone is somehow NULL or not a real IANA zone Intl
// recognizes; tenants.timezone itself is NOT NULL DEFAULT 'Asia/Bangkok'
// at the schema level, so this fallback should be unreachable in
// practice, but a corrupted/invalid value must never crash the whole
// calculation.
export const DEFAULT_TIMEZONE_FALLBACK = "Asia/Bangkok";

export function isValidTimeZone(timezone: string): boolean {
  try {
    // Constructing is the validation -- Intl throws RangeError for an
    // unrecognized zone name, nothing else to do with the instance itself.
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

// Corrective audit, Round 7 (2026-08-31): now returns whether the
// fallback was actually applied, not just the resolved zone -- "ต้อง
// บันทึก/สังเกตได้ แต่ห้ามทำให้ request ล้ม" (must be logged/observable,
// but must never fail the request). The request still always succeeds
// with a usable timezone either way; fallbackApplied is surfaced on the
// returned preview and logged server-side so a corrupted/missing
// tenants.timezone value is visible without ever being fatal.
async function getTenantTimezone(tenantId: number): Promise<{ timezone: string; fallbackApplied: boolean }> {
  const result = await db.query<{ timezone: string | null }>(
    `SELECT timezone FROM tenants WHERE id = $1;`,
    [tenantId],
  );

  const raw = result.rows[0]?.timezone;

  if (!raw || !isValidTimeZone(raw)) {
    console.warn(
      `[morning-brief] tenant ${tenantId} has an invalid/missing timezone (${JSON.stringify(raw)}) -- falling back to ${DEFAULT_TIMEZONE_FALLBACK}.`,
    );
    return { timezone: DEFAULT_TIMEZONE_FALLBACK, fallbackApplied: true };
  }

  return { timezone: raw, fallbackApplied: false };
}

// Computes "midnight on {year}-{month}-{day} in {timeZone}" as a real UTC
// instant -- DST-safe because it reads the ACTUAL UTC offset Intl reports
// for that specific calendar date (which already reflects whether DST is
// in effect on that date), rather than assuming a fixed offset. Standard
// two-pass technique: guess midnight UTC, ask what wall-clock time that
// instant reads as in the target zone, use the difference as the zone's
// real offset for that date, then correct the guess by it.
export function zonedMidnightUtc(year: number, month: number, day: number, timeZone: string): Date {
  const guess = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(guess);

  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  // Some environments report midnight as hour "24" rather than "00" under
  // hour12: false -- normalize it before using it in Date.UTC.
  const hour = get("hour") === 24 ? 0 : get("hour");

  const zonedAsIfUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"));
  const offsetMs = zonedAsIfUtc - guess.getTime();

  return new Date(guess.getTime() - offsetMs);
}

function zonedDateParts(date: Date, timeZone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  return {
    year: Number(parts.find((p) => p.type === "year")?.value),
    month: Number(parts.find((p) => p.type === "month")?.value),
    day: Number(parts.find((p) => p.type === "day")?.value),
  };
}

// Adds `days` calendar days to a {year,month,day} triple using a plain
// UTC-anchored Date for the arithmetic only (never for the actual
// timezone-aware boundary, which zonedMidnightUtc computes separately) --
// JS's own Date.UTC correctly rolls over month/year boundaries.
function addCalendarDays(parts: { year: number; month: number; day: number }, days: number) {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export type MorningBriefPreview = {
  tenantId: number;
  timezone: string;
  // Corrective audit, Round 7 (2026-08-31): surfaces whether
  // getTenantTimezone had to fall back -- see that function's own
  // comment. Always false in practice today (tenants.timezone is NOT
  // NULL DEFAULT 'Asia/Bangkok'), but never silently swallowed.
  timezoneFallbackApplied: boolean;
  // "งานพร้อมตรวจ" -- studio_scheduled_posts.review_status = 'pending',
  // the pre-existing internal-review gate (distinct from needs_review,
  // the auto-publish worker's own ambiguous-outcome status, which has
  // its own separate field below).
  //
  // Corrective audit, Round 7 (2026-08-31), requirement #5 (verified,
  // disclosed, not changed): review_status and the worker's own `status`
  // column are independent -- the real claim-eligibility query
  // (agenda-cmo-worker.ts's ELIGIBILITY_WHERE_SQL) does NOT check
  // review_status at all, only status/scheduled_at/
  // auto_publish_authorized_at. A row could in principle be BOTH
  // review_status='pending' (counted here) AND status='needs_review'/
  // 'failed'/etc (counted below) at the same time -- these two counts are
  // not guaranteed mutually exclusive by the schema. In practice this
  // never happens today: grepped the whole codebase and nothing anywhere
  // ever sets review_status to 'pending' (it defaults to 'approved' and
  // stays there), so readyForReview is always 0 and no real overlap is
  // reachable. If a future feature starts creating pending-review rows
  // that are ALSO auto-publish-eligible, this boundary would need a real
  // product decision (should the worker skip pending-review rows? should
  // "ready for review" exclude rows the worker already processed?) --
  // deliberately not guessed at here. failed/needsReview/overdue ARE
  // mutually exclusive with each other and with publishingToday/
  // publishingTomorrow (status is a single-valued column; today/tomorrow
  // date ranges are disjoint), verified directly against the CHECK
  // constraint.
  readyForReview: number;
  publishingToday: number;
  publishingTomorrow: number;
  failed: number;
  needsReview: number;
  overdue: number;
  deepLinks: {
    readyForReview: string;
    today: string;
    tomorrow: string;
    failed: string;
    needsReview: string;
    overdue: string;
  };
};

const AGENDA_CMO_BASE_URL = "/app/agenda-cmo";

function deepLink(query: string): string {
  return `${AGENDA_CMO_BASE_URL}?${query}`;
}

// Pure read -- one batched query, no write of any kind (dry-run by
// construction, not by a special flag). `now` is an injectable parameter
// specifically so tests can pin a fixed instant rather than depending on
// the real clock (needed for the DST-boundary tests this round requires).
export async function computeMorningBriefPreview(
  tenantId: number,
  now: Date = new Date(),
): Promise<MorningBriefPreview> {
  const { timezone, fallbackApplied } = await getTenantTimezone(tenantId);

  const todayParts = zonedDateParts(now, timezone);
  const tomorrowParts = addCalendarDays(todayParts, 1);
  const dayAfterTomorrowParts = addCalendarDays(todayParts, 2);

  const todayStart = zonedMidnightUtc(todayParts.year, todayParts.month, todayParts.day, timezone);
  const tomorrowStart = zonedMidnightUtc(tomorrowParts.year, tomorrowParts.month, tomorrowParts.day, timezone);
  const dayAfterTomorrowStart = zonedMidnightUtc(
    dayAfterTomorrowParts.year,
    dayAfterTomorrowParts.month,
    dayAfterTomorrowParts.day,
    timezone,
  );

  const result = await db.query<{
    ready_for_review: string;
    publishing_today: string;
    publishing_tomorrow: string;
    failed: string;
    needs_review: string;
    overdue: string;
  }>(
    `
      SELECT
        COUNT(*) FILTER (WHERE review_status = 'pending')::text AS ready_for_review,
        COUNT(*) FILTER (WHERE status = 'scheduled' AND scheduled_at >= $2 AND scheduled_at < $3)::text AS publishing_today,
        COUNT(*) FILTER (WHERE status = 'scheduled' AND scheduled_at >= $3 AND scheduled_at < $4)::text AS publishing_tomorrow,
        COUNT(*) FILTER (WHERE status = 'failed')::text AS failed,
        COUNT(*) FILTER (WHERE status = 'needs_review')::text AS needs_review,
        COUNT(*) FILTER (WHERE status = 'blocked' AND error_message = $5)::text AS overdue
      FROM studio_scheduled_posts
      WHERE tenant_id = $1;
    `,
    [
      tenantId,
      todayStart.toISOString(),
      tomorrowStart.toISOString(),
      dayAfterTomorrowStart.toISOString(),
      OVERDUE_BLOCK_REASON,
    ],
  );

  const row = result.rows[0];

  return {
    tenantId,
    timezone,
    timezoneFallbackApplied: fallbackApplied,
    readyForReview: Number(row?.ready_for_review ?? 0),
    publishingToday: Number(row?.publishing_today ?? 0),
    publishingTomorrow: Number(row?.publishing_tomorrow ?? 0),
    failed: Number(row?.failed ?? 0),
    needsReview: Number(row?.needs_review ?? 0),
    overdue: Number(row?.overdue ?? 0),
    deepLinks: {
      readyForReview: deepLink("status=pending_review"),
      today: deepLink("status=today"),
      tomorrow: deepLink("status=tomorrow"),
      failed: deepLink("status=failed"),
      needsReview: deepLink("status=needs_review"),
      overdue: deepLink("status=overdue"),
    },
  };
}
