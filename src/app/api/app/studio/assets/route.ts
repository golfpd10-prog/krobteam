import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { saveMediaFile } from "@/lib/media-storage";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

const IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

const VIDEO_MIME_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

// Generous for a short clip -- matches publishing/post/route.ts's own
// limit, same reasoning (Graph API's own upload limit is well above
// this anyway).
const MAX_FILE_SIZE = 50 * 1024 * 1024;

type StudioAssetRow = {
  id: string;
  type: "image" | "video";
  file_url: string;
  source: "chat" | "upload";
  prompt_used: string | null;
  character_ref_id: string | null;
  product_ref_id: string | null;
  created_at: string;
  posted: boolean;
  scheduled: boolean;
};

function parsePositiveInteger(value: string | null): number | null {
  if (value === null) {
    return null;
  }

  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const requestedTenantId = parsePositiveInteger(
    searchParams.get("tenantId"),
  );
  const typeFilter = searchParams.get("type");

  if (
    typeFilter !== null &&
    typeFilter !== "image" &&
    typeFilter !== "video"
  ) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "type must be 'image' or 'video'",
      },
      { status: 400 },
    );
  }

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

  // posted = has this asset ever actually gone out via /api/app/publishing/
  // post (post_groups.studio_asset_id, see that column's own comment).
  // scheduled = has it been queued via the Studio Post tab's "ตั้งเวลา"
  // bookmark (studio_scheduled_posts.studio_asset_id) -- a pending-only
  // bookmark, not an actual publish (see that table's own comment), so an
  // asset can be scheduled without being posted, posted without ever
  // having been scheduled, or (rarely) both. Both badges are informational
  // only, item #1/#2 of the 2026-08-19 Studio fix pass -- StudioPostTab.tsx
  // (Post tab's own picker) and StudioLibraryTab.tsx (Library tab) both
  // read these from this one endpoint so the two can never show
  // conflicting answers to "has this been posted/scheduled already."
  const result = await db.query<StudioAssetRow>(
    `
      SELECT
        sa.id, sa.type, sa.file_url, sa.source, sa.prompt_used,
        sa.character_ref_id, sa.product_ref_id, sa.created_at,
        EXISTS (
          SELECT 1 FROM post_groups pg WHERE pg.studio_asset_id = sa.id
        ) AS posted,
        EXISTS (
          SELECT 1 FROM studio_scheduled_posts sp WHERE sp.studio_asset_id = sa.id
        ) AS scheduled
      FROM studio_assets sa
      WHERE sa.tenant_id = $1
        AND ($2::varchar IS NULL OR sa.type = $2)
      ORDER BY sa.created_at DESC
      LIMIT 200;
    `,
    [tenantId, typeFilter],
  );

  return NextResponse.json({
    assets: result.rows.map((row) => ({
      id: Number(row.id),
      type: row.type,
      fileUrl: row.file_url,
      source: row.source,
      promptUsed: row.prompt_used,
      characterRefId: row.character_ref_id
        ? Number(row.character_ref_id)
        : null,
      productRefId: row.product_ref_id
        ? Number(row.product_ref_id)
        : null,
      createdAt: row.created_at,
      posted: row.posted,
      scheduled: row.scheduled,
    })),
  });
}

// Promotes an ad-hoc uploaded file into a real studio_assets row (source
// 'upload') -- built specifically so StudioPostTab.tsx's "ตั้งเวลา" action
// can schedule a file the Owner just picked, not only something already
// in the library. studio_scheduled_posts.studio_asset_id is a required
// FK (see its own migration), so a bookmark can never point at an
// in-memory File that only exists in the browser -- this route is what
// gives it something real to point at first. Once created, the asset
// also shows up in the library picker going forward (same table, same
// GET above) -- a reasonable, not-accidental side effect: "every file
// you've ever posted or scheduled becomes reusable later" matches
// studio_assets' own doc comment ("library of every image/video").
export async function POST(request: NextRequest) {
  const formData = await request.formData();

  const requestedTenantId = (() => {
    const raw = formData.get("tenantId");
    return typeof raw === "string" ? parsePositiveInteger(raw) : null;
  })();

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

  const fileEntry = formData.get("file");

  if (!(fileEntry instanceof File)) {
    return NextResponse.json(
      { error: "กรุณาเลือกไฟล์รูปหรือวิดีโอ" },
      { status: 400 },
    );
  }

  if (fileEntry.size === 0) {
    return NextResponse.json({ error: "ไฟล์ไม่มีข้อมูล" }, { status: 400 });
  }

  if (fileEntry.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      { error: "File size must not exceed 50 MB" },
      { status: 400 },
    );
  }

  const isImage = IMAGE_MIME_TYPES.has(fileEntry.type);
  const isVideo = VIDEO_MIME_TYPES.has(fileEntry.type);

  if (!isImage && !isVideo) {
    return NextResponse.json(
      {
        error:
          "Only image (jpg/png/gif/webp) or video (mp4/mov/webm) files are supported",
      },
      { status: 400 },
    );
  }

  const arrayBuffer = await fileEntry.arrayBuffer();
  const savedMedia = await saveMediaFile({
    subdirectory: `studio-assets/${tenantId}`,
    filename: fileEntry.name,
    data: Buffer.from(arrayBuffer),
  });

  const inserted = await db.query<{
    id: string;
    type: "image" | "video";
    file_url: string;
    created_at: string;
  }>(
    `
      INSERT INTO studio_assets (tenant_id, type, file_url, source)
      VALUES ($1, $2, $3, 'upload')
      RETURNING id, type, file_url, created_at;
    `,
    [tenantId, isVideo ? "video" : "image", savedMedia.url],
  );

  const asset = inserted.rows[0];

  return NextResponse.json(
    {
      asset: {
        id: Number(asset.id),
        type: asset.type,
        fileUrl: asset.file_url,
        source: "upload" as const,
        promptUsed: null,
        characterRefId: null,
        productRefId: null,
        createdAt: asset.created_at,
        posted: false,
        scheduled: false,
      },
    },
    { status: 201 },
  );
}
