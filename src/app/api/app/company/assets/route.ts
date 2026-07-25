import { NextRequest, NextResponse } from "next/server";

import { saveMediaFile } from "@/lib/media-storage";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import {
  saveCompanyAssetUrl,
  type CompanyAssetKind,
} from "@/lib/owner-tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILE_SIZE = 5 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
]);

const ASSET_KINDS = new Set<CompanyAssetKind>([
  "logo",
  "signature",
  "stamp",
]);

function isCompanyAssetKind(
  value: FormDataEntryValue | null,
): value is CompanyAssetKind {
  return (
    typeof value === "string" &&
    ASSET_KINDS.has(value as CompanyAssetKind)
  );
}

function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split(".");

  return parts.length < 2 ? "" : (parts.at(-1) ?? "");
}

// Uploads a real logo/signature/stamp image the Owner picks from their
// computer, replacing the fixed emoji/color swatch (logoKey) that was the
// only option before -- see AGENTS.md bug report ("ฟีเจอร์ที่ยังขาด: หน้า
// 'ข้อมูลบริษัท'"). Saves immediately on selection (not gated behind the
// rest of the "ข้อมูลบริษัท" form's own save button), mirroring the
// Knowledge Base document upload route's FormData pattern.
export async function POST(request: NextRequest) {
  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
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

  let formData: FormData;

  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Validation error", message: "Invalid form data" },
      { status: 400 },
    );
  }

  const kindEntry = formData.get("kind");

  if (!isCompanyAssetKind(kindEntry)) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "kind ต้องเป็น logo, signature หรือ stamp",
      },
      { status: 400 },
    );
  }

  const fileEntry = formData.get("file");

  if (!(fileEntry instanceof File)) {
    return NextResponse.json(
      { error: "Validation error", message: "กรุณาเลือกไฟล์" },
      { status: 400 },
    );
  }

  if (fileEntry.size === 0) {
    return NextResponse.json(
      { error: "Validation error", message: "ไฟล์ไม่มีข้อมูล" },
      { status: 400 },
    );
  }

  if (fileEntry.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "ขนาดไฟล์ต้องไม่เกิน 5 MB",
      },
      { status: 400 },
    );
  }

  const extension = getFileExtension(fileEntry.name);

  if (!ALLOWED_EXTENSIONS.has(extension)) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "รองรับเฉพาะไฟล์ PNG, JPG และ WEBP",
      },
      { status: 400 },
    );
  }

  const buffer = Buffer.from(await fileEntry.arrayBuffer());

  const saved = await saveMediaFile({
    subdirectory: `company/${tenantId}/${kindEntry}`,
    filename: fileEntry.name,
    data: buffer,
  });

  await saveCompanyAssetUrl(tenantId, kindEntry, saved.url);

  return NextResponse.json({ ok: true, url: saved.url });
}

// Lets the Owner remove an uploaded image and fall back to the emoji/color
// swatch (logo) or to having none at all (signature/stamp).
export async function DELETE(request: NextRequest) {
  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(null);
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

  const { searchParams } = new URL(request.url);
  const kindParam = searchParams.get("kind");

  if (!isCompanyAssetKind(kindParam)) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "kind ต้องเป็น logo, signature หรือ stamp",
      },
      { status: 400 },
    );
  }

  await saveCompanyAssetUrl(tenantId, kindParam, null);

  return NextResponse.json({ ok: true });
}
