import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";
import { disconnectSocialAccount } from "@/lib/social-account-disconnect";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

type SocialAccountRow = {
  id: string;
  tenant_id: string;
};

function parsePositiveInteger(
  value: string,
): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
}

// Agenda CMO auto-publish worker, Round 6 (2026-08-29): decision 3's
// account-disconnect warning -- see disconnectSocialAccount's own comment
// for the full in_flight/needs_confirmation/terminal design. `confirmed`
// is read from an OPTIONAL JSON body (a plain DELETE with no body at all,
// the pre-Round-6 request shape, is still valid and behaves exactly like
// "not yet confirmed" -- backward compatible for any caller that hasn't
// been updated).
export async function DELETE(
  request: NextRequest,
  context: RouteContext,
) {
  const { id } = await context.params;
  const accountId = parsePositiveInteger(id);

  if (accountId === null) {
    return NextResponse.json(
      { error: "Invalid ID" },
      { status: 400 },
    );
  }

  // Originally Facebook-only (this route predates Instagram/TikTok
  // Content) -- widened 2026-09-03 after TikTok's "Disconnect" button
  // (ConnectionsManager.tsx's TikTokCard, wired to this same generic-
  // looking endpoint) hit the old `platform = 'facebook'` filter, found no
  // row for a tiktok account, and returned a Facebook-specific 404 without
  // ever reaching disconnectSocialAccount() below -- so nothing was
  // actually deleted. Scoped to the same platform set
  // publishing/accounts/route.ts (GET) already exposes, not a bare
  // wildcard -- keeps this DELETE consistent with what's actually
  // connectable/listed, and any future platform added there needs the
  // same explicit addition here rather than silently working by accident.
  const accountResult =
    await db.query<SocialAccountRow>(
      `
        SELECT id, tenant_id
        FROM social_accounts
        WHERE id = $1 AND platform IN ('facebook', 'instagram', 'tiktok');
      `,
      [accountId],
    );

  const account = accountResult.rows[0];

  if (!account) {
    return NextResponse.json(
      { error: "ไม่พบบัญชีที่เชื่อมต่อ" },
      { status: 404 },
    );
  }

  let user;

  try {
    user = await assertTenantAccessible(
      Number(account.tenant_id),
    );
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  let confirmed = false;

  try {
    const body = (await request.json()) as { confirmed?: unknown };
    confirmed = body.confirmed === true;
  } catch {
    // No body (or invalid JSON) -- treated as confirmed=false, matching
    // the pre-Round-6 plain-DELETE request shape. Never a hard error: a
    // caller that hasn't been updated to send a body should get the same
    // "needs confirmation" response a fresh request would, not a 400.
  }

  const result = await disconnectSocialAccount(
    Number(account.tenant_id),
    accountId,
    user.id,
    confirmed,
  );

  if (result.outcome === "not_found") {
    return NextResponse.json(
      { error: "ไม่พบบัญชีที่เชื่อมต่อ" },
      { status: 404 },
    );
  }

  if (result.outcome === "in_flight") {
    return NextResponse.json(
      {
        error:
          "ระบบกำลังประมวลผลโพสต์อัตโนมัติของบัญชีนี้อยู่ กรุณาลองใหม่อีกครั้งในอีกสักครู่",
      },
      { status: 409 },
    );
  }

  if (result.outcome === "needs_confirmation") {
    return NextResponse.json(
      {
        error:
          "บัญชีนี้มีรายการตั้งเวลาโพสต์อัตโนมัติที่ยังไม่เสร็จสิ้นอยู่ การตัดการเชื่อมต่อจะยกเลิกรายการเหล่านั้นไปด้วยและกู้คืนไม่ได้",
        affectedSchedules: result.affected,
      },
      { status: 409 },
    );
  }

  return NextResponse.json({
    message: "ยกเลิกการเชื่อมต่อสำเร็จ",
  });
}
