import { NextRequest, NextResponse } from "next/server";

import { saveMediaFile } from "@/lib/media-storage";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILE_SIZE = 10 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);

function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split(".");
  return parts.length < 2 ? "" : (parts.at(-1) ?? "");
}

// Generic image upload for KrobStudio -- backs both the chat tab's
// reference-image paperclip and the character/product creation modals.
// Mirrors src/app/api/app/company/assets/route.ts's FormData pattern, but
// only ever returns the saved URL (no DB write here -- callers persist it
// themselves onto whichever row it belongs to).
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
      { error: "Validation error", message: "ขนาดไฟล์ต้องไม่เกิน 10 MB" },
      { status: 400 },
    );
  }

  const extension = getFileExtension(fileEntry.name);

  if (!ALLOWED_EXTENSIONS.has(extension)) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "รองรับเฉพาะไฟล์ PNG, JPG, WEBP หรือ GIF",
      },
      { status: 400 },
    );
  }

  const buffer = Buffer.from(await fileEntry.arrayBuffer());

  const saved = await saveMediaFile({
    subdirectory: `krobstudio/${tenantId}/uploads`,
    filename: fileEntry.name,
    data: buffer,
  });

  return NextResponse.json({ ok: true, url: saved.url });
}
