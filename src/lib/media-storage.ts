import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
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
