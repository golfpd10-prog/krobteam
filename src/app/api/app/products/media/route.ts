import { NextRequest, NextResponse } from "next/server";

import { saveMediaFile } from "@/lib/media-storage";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILE_SIZE = 20 * 1024 * 1024;

const ALLOWED_EXTENSIONS: Record<"image" | "video", Set<string>> = {
  image: new Set(["png", "jpg", "jpeg", "webp"]),
  video: new Set(["mp4", "webm", "mov"]),
};

function isMediaKind(value: FormDataEntryValue | null): value is "image" | "video" {
  return value === "image" || value === "video";
}

function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split(".");

  return parts.length < 2 ? "" : (parts.at(-1) ?? "");
}

// Generic upload for the Products form's Basic Info section (up to 5
// images + 1 optional video, Round 6) -- returns just a URL, not tied to
// an existing product row, since a product being created doesn't have an
// id yet. The form accumulates returned URLs client-side and submits them
// with the rest of the product payload on save. Same saveMediaFile/
// extension-allowlist pattern as src/app/api/app/company/assets/route.ts.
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

  if (!isMediaKind(kindEntry)) {
    return NextResponse.json(
      { error: "Validation error", message: "kind ต้องเป็น image หรือ video" },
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
      { error: "Validation error", message: "ขนาดไฟล์ต้องไม่เกิน 20 MB" },
      { status: 400 },
    );
  }

  const extension = getFileExtension(fileEntry.name);

  if (!ALLOWED_EXTENSIONS[kindEntry].has(extension)) {
    return NextResponse.json(
      {
        error: "Validation error",
        message:
          kindEntry === "image"
            ? "รองรับเฉพาะไฟล์ PNG, JPG และ WEBP"
            : "รองรับเฉพาะไฟล์ MP4, WEBM และ MOV",
      },
      { status: 400 },
    );
  }

  const buffer = Buffer.from(await fileEntry.arrayBuffer());

  const saved = await saveMediaFile({
    subdirectory: `products/${tenantId}/${kindEntry}`,
    filename: fileEntry.name,
    data: buffer,
  });

  return NextResponse.json({ ok: true, url: saved.url });
}
