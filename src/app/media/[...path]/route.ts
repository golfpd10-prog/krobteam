import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Deliberately outside src/app/api -- this route never touches the
// database or any pooled connection, so a large image/video download can't
// starve the DB-backed API routes the way it would if it shared their path
// (see the 503-after-approve investigation in Phase 3). It only streams
// bytes off disk.
const MEDIA_ROOT = path.resolve(
  process.env.MEDIA_STORAGE_DIR?.trim() ||
    path.join(process.cwd(), "media-storage"),
);

const EXTENSION_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".pdf": "application/pdf",
  // Lazada order documents (label/receipt HTML, see
  // lazada-order-documents.ts) -- without this, .html fell through to
  // the application/octet-stream fallback below, which forces a download
  // instead of opening inline for the browser's print dialog to use.
  ".html": "text/html",
};

type PageProps = {
  params: Promise<{
    path: string[];
  }>;
};

function resolveMediaPath(
  segments: string[],
): string | null {
  if (segments.length === 0) {
    return null;
  }

  const resolved = path.resolve(
    MEDIA_ROOT,
    ...segments,
  );

  // Guards against ../ traversal in any segment -- the resolved path must
  // stay inside MEDIA_ROOT.
  if (
    resolved !== MEDIA_ROOT &&
    !resolved.startsWith(MEDIA_ROOT + path.sep)
  ) {
    return null;
  }

  return resolved;
}

export async function GET(
  _request: NextRequest,
  { params }: PageProps,
) {
  const { path: segments } = await params;
  const filePath = resolveMediaPath(segments);

  if (!filePath) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404 },
    );
  }

  let fileStat;

  try {
    fileStat = await stat(filePath);
  } catch {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404 },
    );
  }

  if (!fileStat.isFile()) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404 },
    );
  }

  const extension = path
    .extname(filePath)
    .toLowerCase();

  const mimeType =
    EXTENSION_MIME_TYPES[extension] ??
    "application/octet-stream";

  const body = Readable.toWeb(
    createReadStream(filePath),
  ) as ReadableStream<Uint8Array>;

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(fileStat.size),
      // Filenames under MEDIA_ROOT are content-addressed by the writer
      // (see media-storage.ts) -- safe to cache forever.
      "Cache-Control":
        "public, max-age=31536000, immutable",
      ...(mimeType === "application/octet-stream"
        ? { "Content-Disposition": "attachment" }
        : {}),
    },
  });
}
