import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Instagram's content-publishing endpoint only accepts JPEG for
// image_url (confirmed against Meta's own docs, 2026-08-17) -- Studio's
// generated images are PNG (gpt-image-2's own output format), so a post
// to Instagram needs this conversion step first. Same ffmpeg-subprocess
// pattern as gemini-tts.ts's runFfmpeg (Story mode) -- ffmpeg is already
// confirmed installed in this image for that feature.
function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args);
    let stderr = "";

    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on("error", (error) => {
      reject(
        new Error(
          `Failed to run ffmpeg (is it installed?): ${error.message}`,
        ),
      );
    });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-2000)}`));
    });
  });
}

export async function convertImageToJpeg(input: Buffer): Promise<Buffer> {
  const inputPath = path.join(tmpdir(), `ig-convert-in-${randomUUID()}`);
  const outputPath = path.join(tmpdir(), `ig-convert-out-${randomUUID()}.jpg`);

  try {
    await writeFile(inputPath, input);
    // -q:v 4 -- ffmpeg's JPEG quality scale is 2 (best) to 31 (worst); 4
    // is visually near-lossless while keeping file size reasonable, no
    // particular Instagram requirement behind this exact number.
    await runFfmpeg(["-y", "-i", inputPath, "-q:v", "4", outputPath]);

    return await readFile(outputPath);
  } finally {
    await Promise.all([
      unlink(inputPath).catch(() => undefined),
      unlink(outputPath).catch(() => undefined),
    ]);
  }
}
