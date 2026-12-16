import { NextRequest, NextResponse } from "next/server";

import { recordAuditSafely } from "@/lib/admin-audit";
import { db } from "@/lib/db";
import { requireAdminUser } from "@/lib/require-admin";
import {
  MediaProcessingError,
  UploadValidationError,
  saveUpload,
  type UploadKind,
} from "@/lib/website-uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isUploadKind(value: FormDataEntryValue | null): value is UploadKind {
  return value === "image" || value === "logo" || value === "video";
}

export async function POST(request: NextRequest) {
  const user = await requireAdminUser();

  if (!user) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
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

  if (!isUploadKind(kindEntry)) {
    return NextResponse.json(
      { error: "Validation error", message: "kind ต้องเป็น image, logo หรือ video" },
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

  const data = Buffer.from(await fileEntry.arrayBuffer());

  try {
    const result = await saveUpload({
      kind: kindEntry,
      filename: fileEntry.name,
      data,
    });

    await recordAuditSafely(db, {
      userId: user.id,
      action: "website.upload",
      target: result.url,
      detail: { kind: kindEntry, url: result.url },
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof UploadValidationError) {
      return NextResponse.json(
        { error: "Validation error", message: error.message },
        { status: 400 },
      );
    }

    if (error instanceof MediaProcessingError) {
      return NextResponse.json(
        { error: "Processing error", message: error.message },
        { status: 422 },
      );
    }

    throw error;
  }
}
