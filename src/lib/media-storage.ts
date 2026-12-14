import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Mirrors MEDIA_ROOT in src/app/media/[...path]/route.ts -- kept as a
// separate constant rather than a shared import so the read path (route
// handler) and write path (this file) can't accidentally diverge through a
// transitive import change.
const MEDIA_ROOT = path.resolve(
  process.env.MEDIA_STORAGE_DIR?.trim() ||
    path.join(process.cwd(), "media-storage"),
);

function sanitizeFilename(filename: string): string {
  const trimmed = filename.trim() || "file";
  return trimmed.replace(/[^a-zA-Z0-9._-]/g, "_");
}

/**
 * Writes a generated/uploaded file to disk under MEDIA_STORAGE_DIR and
 * returns the URL src/app/media/[...path]/route.ts will serve it at.
 * Nothing here touches the database -- callers persist the returned url
 * (plus mimeType/sizeBytes/filename) into a chat message's
 * `attachments` metadata (see src/lib/chat-attachments.ts) themselves.
 */
export async function saveMediaFile(input: {
  subdirectory: string;
  filename: string;
  data: Buffer;
}): Promise<{ url: string; sizeBytes: number }> {
  const safeSubdirectory = input.subdirectory
    .split("/")
    .map(sanitizeFilename)
    .join("/");

  const storedFilename = `${randomUUID()}-${sanitizeFilename(input.filename)}`;

  const targetDirectory = path.join(
    MEDIA_ROOT,
    safeSubdirectory,
  );

  await mkdir(targetDirectory, { recursive: true });

  await writeFile(
    path.join(targetDirectory, storedFilename),
    input.data,
  );

  return {
    url: `/media/${safeSubdirectory}/${storedFilename}`,
    sizeBytes: input.data.byteLength,
  };
}

const EXTENSION_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  // Added for publishing/jobs/[id]/retry/route.ts -- re-derives the
  // mimetype graphPostMultipart's multipart Content-Type needs from a
  // stored media_url alone (publishing_jobs keeps no mimeType column of
  // its own). Every other caller of readMediaFileFromUrl only ever
  // touches images, so these were simply never needed before.
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

/**
 * Reads a file previously saved via saveMediaFile back off disk, given the
 * `/media/...` URL saveMediaFile returned. Used by callers that need the
 * raw bytes server-side (e.g. KrobStudio folding an Owner-uploaded
 * reference image into a vision-model prompt-enhancement call -- see
 * enhanceImagePromptForPoster in image-creator.ts) rather than just
 * serving them to a browser the way src/app/media/[...path]/route.ts does.
 * Mirrors that route's own path-traversal guard since this accepts the
 * same untrusted-shaped `/media/...` string.
 */
export async function readMediaFileFromUrl(
  url: string,
): Promise<{ data: Buffer; mimeType: string } | null> {
  if (!url.startsWith("/media/")) {
    return null;
  }

  const relativePath = url.slice("/media/".length);
  const resolved = path.resolve(MEDIA_ROOT, relativePath);

  if (
    resolved !== MEDIA_ROOT &&
    !resolved.startsWith(MEDIA_ROOT + path.sep)
  ) {
    return null;
  }

  try {
    const data = await readFile(resolved);
    const extension = path.extname(resolved).toLowerCase();
    const mimeType =
      EXTENSION_MIME_TYPES[extension] ?? "application/octet-stream";

    return { data, mimeType };
  } catch {
    return null;
  }
}
