import { NextRequest, NextResponse } from "next/server";

import {
  createScheduledPost,
  listScheduledPosts,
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
  socialAccountId?: unknown;
  studioAssetId?: unknown;
  studioProductId?: unknown;
  caption?: unknown;
  scheduledAt?: unknown;
};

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

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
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

  const socialAccountId =
    typeof body.socialAccountId === "number" ? body.socialAccountId : null;
  const studioAssetId =
    typeof body.studioAssetId === "number" ? body.studioAssetId : null;
  const scheduledAt =
    typeof body.scheduledAt === "string" ? body.scheduledAt : null;

  if (!socialAccountId || !studioAssetId || !scheduledAt) {
    return NextResponse.json(
      {
        error:
          "กรุณาเลือกผลงาน, Facebook Page และเวลาที่ต้องการตั้งเวลาให้ครบ",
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

  const post = await createScheduledPost(tenantId, {
    socialAccountId,
    studioAssetId,
    studioProductId:
      typeof body.studioProductId === "number" ? body.studioProductId : null,
    caption: typeof body.caption === "string" ? body.caption : null,
    scheduledAt: scheduledDate.toISOString(),
  });

  return NextResponse.json({ post }, { status: 201 });
}
