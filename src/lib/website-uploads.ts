// Upload + media-processing logic for the "จัดการเว็บไซต์" admin feature
// (src/lib/website-content.ts is the content.js read/write/validate side;
// this file is the image/video upload side). No Next.js-specific imports,
// same reasoning as website-content.ts -- testable standalone against a
// scratch uploads directory before being wired into a route.
import { execFile } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

import sharp, { type OutputInfo } from "sharp";

const execFileAsync = promisify(execFile);

const SITE_DIR = path.resolve(
  process.env.WEBSITE_SITE_DIR?.trim() || "/var/www/krobteam/site",
);
const UPLOADS_DIR = path.join(SITE_DIR, "uploads");

// Phase 1 deliberately does not transcode video -- see the plan's own
// note on this (ffmpeg transcoding a file this size synchronously inside
// one HTTP request risks a very long-held request with no job queue to
// hand it off to). Only poster-frame extraction (fast, ~1 decoded frame)
// runs synchronously here.
const MAX_IMAGE_SIZE = 15 * 1024 * 1024;
const MAX_LOGO_SIZE = 15 * 1024 * 1024;
const MAX_VIDEO_SIZE = 80 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);
const VIDEO_EXTENSIONS = new Set(["mp4"]);

const FFPROBE_TIMEOUT_MS = 15_000;
const FFMPEG_TIMEOUT_MS = 30_000;

export class UploadValidationError extends Error {}
export class MediaProcessingError extends Error {}

export type UploadKind = "image" | "logo" | "video";

export type UploadResult = {
  url: string;
  poster?: string;
};

function getExtension(filename: string): string {
  const parts = filename.toLowerCase().split(".");
  return parts.length < 2 ? "" : (parts.at(-1) ?? "");
}

async function ensureUploadsDir(): Promise<void> {
  await mkdir(UPLOADS_DIR, { recursive: true, mode: 0o755 });
}

function randomFilename(extension: string): string {
  return `${randomUUID()}.${extension}`;
}

async function saveBuffer(
  filename: string,
  data: Buffer,
): Promise<string> {
  await ensureUploadsDir();
  await writeFile(path.join(UPLOADS_DIR, filename), data, {
    mode: 0o644,
  });

  return `/site/uploads/${filename}`;
}

// Trim uniform background, pad back a proportional border (so a trimmed
// logo doesn't end up touching the card edge), cap at 600px, always PNG
// (keeps a transparent border regardless of the source format).
async function processLogo(data: Buffer): Promise<Buffer> {
  let trimmed: { data: Buffer; info: OutputInfo };

  try {
    trimmed = await sharp(data).trim().toBuffer({
      resolveWithObject: true,
    });
  } catch (error) {
    throw new MediaProcessingError(
      `ประมวลผลรูปโลโก้ไม่สำเร็จ: ${(error as Error).message}`,
    );
  }

  const borderSize = Math.round(
    Math.max(trimmed.info.width, trimmed.info.height) * 0.04,
  );

  try {
    return await sharp(trimmed.data)
      .extend({
        top: borderSize,
        bottom: borderSize,
        left: borderSize,
        right: borderSize,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .resize({
        width: 600,
        height: 600,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
  } catch (error) {
    throw new MediaProcessingError(
      `ประมวลผลรูปโลโก้ไม่สำเร็จ: ${(error as Error).message}`,
    );
  }
}

// Non-logo images: just cap dimensions, keep the original format and no
// trim/border -- that treatment is specific to logos.
async function processGeneralImage(data: Buffer): Promise<Buffer> {
  try {
    return await sharp(data)
      .resize({
        width: 2000,
        height: 2000,
        fit: "inside",
        withoutEnlargement: true,
      })
      .toBuffer();
  } catch (error) {
    throw new MediaProcessingError(
      `ประมวลผลรูปไม่สำเร็จ: ${(error as Error).message}`,
    );
  }
}

async function getVideoDurationSeconds(
  filePath: string,
): Promise<number> {
  // NOT `-of default=noprint_wrapper=1:nokey=1` -- confirmed by a real run
  // (both on this host's ffprobe 6.1.1 and the production container's
  // 8.0.1) that this build rejects it outright ("Failed to set option
  // 'noprint_wrapper'..."), which getVideoDurationSeconds would otherwise
  // swallow into "duration unknown, capture at t=0" for every single
  // upload silently. `csv=p=0` prints the bare number and works on both.
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      filePath,
    ],
    { timeout: FFPROBE_TIMEOUT_MS },
  );

  const value = Number.parseFloat(stdout.trim());
  return Number.isFinite(value) ? value : 0;
}

// Captures the frame at t=2s, or t=0 if the clip is shorter than that --
// matches the spec exactly ("ดึงเฟรมที่วินาทีที่ 2 (ถ้าคลิปสั้นกว่านั้นใช้ 0)").
async function extractPosterFrame(
  videoPath: string,
  posterPath: string,
): Promise<void> {
  const duration = await getVideoDurationSeconds(videoPath);
  const captureTime = duration > 2 ? 2 : 0;

  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-ss",
      String(captureTime),
      "-i",
      videoPath,
      "-frames:v",
      "1",
      "-vf",
      "scale=720:-2",
      "-q:v",
      "3",
      posterPath,
    ],
    { timeout: FFMPEG_TIMEOUT_MS },
  );

  await chmod(posterPath, 0o644);
}

export async function saveUpload(input: {
  kind: UploadKind;
  filename: string;
  data: Buffer;
}): Promise<UploadResult> {
  const extension = getExtension(input.filename);

  if (input.kind === "video") {
    if (!VIDEO_EXTENSIONS.has(extension)) {
      throw new UploadValidationError(
        "ไฟล์วิดีโอต้องเป็น .mp4 เท่านั้น",
      );
    }

    if (input.data.byteLength === 0) {
      throw new UploadValidationError("ไฟล์วิดีโอว่างเปล่า");
    }

    if (input.data.byteLength > MAX_VIDEO_SIZE) {
      throw new UploadValidationError(
        "ไฟล์วิดีโอต้องมีขนาดไม่เกิน 80MB",
      );
    }

    const videoFilename = randomFilename(extension);
    const videoUrl = await saveBuffer(videoFilename, input.data);
    const videoPath = path.join(UPLOADS_DIR, videoFilename);

    const posterFilename = randomFilename("jpg");
    const posterPath = path.join(UPLOADS_DIR, posterFilename);

    try {
      await extractPosterFrame(videoPath, posterPath);
    } catch {
      // The video itself saved fine -- a poster-extraction failure (odd
      // codec, corrupt stream, ffmpeg timeout) shouldn't fail the whole
      // upload. The admin can fill in a cover image manually.
      return { url: videoUrl };
    }

    return { url: videoUrl, poster: `/site/uploads/${posterFilename}` };
  }

  if (!IMAGE_EXTENSIONS.has(extension)) {
    throw new UploadValidationError(
      "ไฟล์รูปต้องเป็น .png, .jpg, .jpeg หรือ .webp เท่านั้น",
    );
  }

  if (input.data.byteLength === 0) {
    throw new UploadValidationError("ไฟล์รูปว่างเปล่า");
  }

  const maxSize = input.kind === "logo" ? MAX_LOGO_SIZE : MAX_IMAGE_SIZE;

  if (input.data.byteLength > maxSize) {
    throw new UploadValidationError(
      `ไฟล์รูปต้องมีขนาดไม่เกิน ${Math.round(maxSize / 1024 / 1024)}MB`,
    );
  }

  if (input.kind === "logo") {
    const processed = await processLogo(input.data);
    const url = await saveBuffer(randomFilename("png"), processed);
    return { url };
  }

  const processed = await processGeneralImage(input.data);
  const url = await saveBuffer(randomFilename(extension), processed);
  return { url };
}
