import { NextRequest, NextResponse } from "next/server";

import { hashIdempotencyPayload, IdempotencyConflictError } from "@/lib/idempotency";
import {
  createScheduledPost,
  listScheduledPosts,
  ScheduleValidationError,
} from "@/lib/studio-schedule";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const tenantIdParam = request.nextUrl.searchParams.get("tenantId");
  const parsedTenantId =
    tenantIdParam !== null && /^\d+$/.test(tenantIdParam)
      ? Number(tenantIdParam)
      : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(parsedTenantId);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  const posts = await listScheduledPosts(tenantId);

  return NextResponse.json({ posts });
}

type CreateScheduledPostBody = {
  tenantId?: unknown;
  // Multi-channel (2026-08-19): socialAccountIds is the current field.
  // socialAccountId (singular) is kept as a fallback for any stale client
  // build during rollout -- same convention as publishing/post/route.ts.
  socialAccountIds?: unknown;
  socialAccountId?: unknown;
  studioAssetId?: unknown;
  studioProductId?: unknown;
  caption?: unknown;
  scheduledAt?: unknown;
  // Idempotency (2026-08-20 audit pass): one key per Schedule
  // confirmation-dialog open, reused across every channel row this one
  // submission creates -- see createScheduledPost's own comment.
  idempotencyKey?: unknown;
  // Agenda CMO auto-publish worker, Round 4 (2026-08-25): must be exactly
  // boolean `true` -- the affirmative-consent checkbox in the schedule
  // confirm dialog. Required for every schedule now; there is no
  // "schedule without consent" path any more (see this round's own
  // requirement that creating a schedule is now the consent moment).
  // Server does not trust this alone -- it only gates whether consent
  // gets granted at all; the actual timestamp/actor/version stamped are
  // always server-derived (see createScheduledPost -> grantAutoPublishConsent).
  consentAccepted?: unknown;
  // Round 4 corrective audit (2026-08-26): the client's own IANA timezone
  // (Intl.DateTimeFormat().resolvedOptions().timeZone) at the moment the
  // consent checkbox was confirmed -- one of the consent fingerprint's
  // own input fields. Required whenever consentAccepted is sent, same as
  // consentAccepted itself.
  consentTimezone?: unknown;
};

function parsePositiveIntegerArray(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(
    (item): item is number => typeof item === "number" && Number.isInteger(item) && item > 0,
  );
}

// Studio โพสต์ tab's "ตั้งเวลา" action -- see the migration's comment: this
// only ever creates a pending bookmark, nothing reads/publishes it
// automatically. Agenda CMO lists whatever this creates.
export async function POST(request: NextRequest) {
  let body: CreateScheduledPostBody;

  try {
    body = (await request.json()) as CreateScheduledPostBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const requestedTenantId =
    typeof body.tenantId === "number" ? body.tenantId : null;

  let tenantId: number;
  let actorUserId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
    tenantId = resolved.tenantId;
    actorUserId = resolved.user.id;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  // Agenda CMO auto-publish worker, Round 4 (2026-08-25): consent is
  // mandatory -- checked before anything else about the payload, so an
  // old client build during rollout gets one clear, specific error rather
  // than silently creating an unconsented row a later screen has to catch.
  if (body.consentAccepted !== true) {
    return NextResponse.json(
      {
        error:
          "กรุณายืนยันว่าท่านรับทราบและยินยอมให้ระบบโพสต์อัตโนมัติตามเวลาที่กำหนด ก่อนตั้งเวลา",
      },
      { status: 400 },
    );
  }

  const consentTimezone =
    typeof body.consentTimezone === "string" && body.consentTimezone.trim().length > 0
      ? body.consentTimezone.trim()
      : null;

  if (!consentTimezone) {
    return NextResponse.json(
      { error: "ไม่พบข้อมูลเขตเวลาของเบราว์เซอร์ กรุณาลองใหม่" },
      { status: 400 },
    );
  }

  const socialAccountIdsFromArray = parsePositiveIntegerArray(
    body.socialAccountIds,
  );
  const socialAccountIds =
    socialAccountIdsFromArray.length > 0
      ? socialAccountIdsFromArray
      : typeof body.socialAccountId === "number"
        ? [body.socialAccountId]
        : [];
  const studioAssetId =
    typeof body.studioAssetId === "number" ? body.studioAssetId : null;
  const scheduledAt =
    typeof body.scheduledAt === "string" ? body.scheduledAt : null;

  if (socialAccountIds.length === 0 || !studioAssetId || !scheduledAt) {
    return NextResponse.json(
      {
        error:
          "กรุณาเลือกผลงาน, บัญชีที่จะโพสต์อย่างน้อย 1 บัญชี และเวลาที่ต้องการตั้งเวลาให้ครบ",
      },
      { status: 400 },
    );
  }

  const scheduledDate = new Date(scheduledAt);

  if (Number.isNaN(scheduledDate.getTime())) {
    return NextResponse.json(
      { error: "รูปแบบวันเวลาไม่ถูกต้อง" },
      { status: 400 },
    );
  }

  const idempotencyKey =
    typeof body.idempotencyKey === "string" && body.idempotencyKey.length > 0
      ? body.idempotencyKey
      : null;
  const studioProductId =
    typeof body.studioProductId === "number" ? body.studioProductId : null;
  const caption = typeof body.caption === "string" ? body.caption : null;
  const scheduledAtIso = scheduledDate.toISOString();

  // One studio_scheduled_posts row per selected channel -- this table has
  // no grouping concept (and doesn't need one: it's a pending-only
  // bookmark list, see the table's own comment, and Agenda CMO's
  // publishing_jobs matcher already keys off social_account_id per row).
  // Sequential, not Promise.all -- at most a handful of rows, and each
  // insert is independent so a partial failure here would leave a
  // confusing half-scheduled state; letting one throw and abort the rest
  // is the simpler, safer behavior for a bookmark nobody's business logic
  // depends on.
  const posts = [];

  try {
    for (const socialAccountId of socialAccountIds) {
      // Hash is per-channel (each row is its own unique-constraint scope,
      // see createScheduledPost's comment) but built from the same fields
      // every channel in this one submission shares, plus the channel id
      // itself -- so a resend with the identical set of channels replays
      // every row, while a resend that swaps which channels are selected
      // is correctly seen as a different payload for the changed ones.
      const payloadHash = idempotencyKey
        ? hashIdempotencyPayload({
            socialAccountId,
            studioAssetId,
            studioProductId,
            caption,
            scheduledAt: scheduledAtIso,
          })
        : undefined;

      const post = await createScheduledPost(tenantId, {
        socialAccountId,
        studioAssetId,
        studioProductId,
        caption,
        scheduledAt: scheduledAtIso,
        idempotencyKey: idempotencyKey ?? undefined,
        payloadHash,
        actorUserId,
        timezone: consentTimezone,
      });

      posts.push(post);
    }
  } catch (error) {
    if (error instanceof IdempotencyConflictError) {
      return NextResponse.json(
        {
          error:
            "This action was already submitted with different content. Please refresh and try again.",
        },
        { status: 409 },
      );
    }

    if (error instanceof ScheduleValidationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    throw error;
  }

  return NextResponse.json({ posts }, { status: 201 });
}
