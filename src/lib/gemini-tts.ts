import { spawn } from "node:child_process";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

// Live-confirmed (2026-08-16): the classic generateContent shape works,
// despite ai.google.dev's own docs describing a different "Interactions
// API" endpoint (v1beta/interactions) for the same feature -- this file
// follows what was actually tested, not what the docs currently say.
const TTS_MODEL = "gemini-2.5-flash-preview-tts";

// Both tested live for Thai narration, both transcribed back exactly
// correct via gpt-4o-transcribe -- no quality difference observed, this
// is just which one Story mode defaults to.
export type TtsVoice = "Kore" | "Puck";

function getApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  return apiKey;
}

type GenerateContentAudioResponse = {
  candidates?: {
    content?: {
      parts?: { inlineData?: { mimeType?: string; data?: string } }[];
    };
  }[];
  error?: { code: number; message: string };
};

// Raw PCM has no container -- Gemini's TTS response is bare samples
// (audio/L16;codec=pcm;rate=24000, confirmed live), so this wraps it in a
// standard WAV header before anything downstream (ffmpeg) can read it.
function pcmToWav(
  pcmBuffer: Buffer,
  sampleRate: number,
  numChannels: number,
  bitsPerSample: number,
): Buffer {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

export type GenerateNarrationInput = {
  // Natural-language style/pacing instruction PLUS the literal text to
  // speak, in one string -- e.g. "Narrate this warmly, excited at the
  // start, drowsy at the nap: <Thai text>". Confirmed live: everything
  // before the spoken content is treated as delivery direction, not
  // spoken aloud itself (verified via transcription round-trip finding
  // only the intended script, never the instruction text).
  text: string;
  voice?: TtsVoice;
};

export type GenerateNarrationResult = {
  wav: Buffer;
  durationSeconds: number;
};

/**
 * Generates real narration audio via Gemini's TTS (plain Gemini API, same
 * GEMINI_API_KEY as Veo -- no separate credential). Returns a real WAV
 * buffer, not yet fit to any target duration -- see fitAudioToDuration
 * below for that step, which the caller runs separately once it knows
 * the actual video length.
 */
export async function generateNarration(
  input: GenerateNarrationInput,
): Promise<GenerateNarrationResult> {
  const apiKey = getApiKey();
  const voice = input.voice ?? "Kore";

  const response = await fetch(
    `${GEMINI_API_BASE}/models/${TTS_MODEL}:generateContent`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: input.text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
          },
        },
      }),
    },
  );

  const body = (await response.json()) as GenerateContentAudioResponse;

  if (body.error) {
    throw new Error(
      `Gemini TTS request failed (${body.error.code}): ${body.error.message}`,
    );
  }

  const part = body.candidates?.[0]?.content?.parts?.[0];
  const base64 = part?.inlineData?.data;

  if (!base64) {
    throw new Error("Gemini TTS did not return audio data");
  }

  const pcm = Buffer.from(base64, "base64");
  // 24000 Hz mono 16-bit -- confirmed live, matches the mimeType Gemini
  // actually returned (audio/L16;codec=pcm;rate=24000) in every real test.
  const wav = pcmToWav(pcm, 24000, 1, 16);

  // WAV data chunk size / (sampleRate * channels * bytesPerSample).
  const durationSeconds = pcm.length / (24000 * 1 * 2);

  return { wav, durationSeconds };
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args);
    let stderr = "";

    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on("error", (error) => {
      // ENOENT here almost always means ffmpeg isn't installed in this
      // environment (see Dockerfile's own comment on this exact gap,
      // discovered building Story mode) -- surfaced as a clear message
      // instead of a bare Node spawn error.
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

/**
 * Speed-adjusts narration audio to match a target duration exactly, via
 * ffmpeg's atempo filter -- narration generated with dramatic pacing
 * instructions ("slow and drowsy at the nap") reliably runs longer than a
 * flat reading, and the Kling clip's duration is fixed once generated.
 * Verified live (2026-08-16): a 1.3x compression, applied to real
 * narration audio, still transcribed back word-for-word correct via
 * gpt-4o-transcribe -- not verified beyond that ratio, so very large
 * mismatches (much longer narration than video) could degrade audibly in
 * ways this hasn't tested.
 */
export async function fitAudioToDuration(
  wavBuffer: Buffer,
  currentDurationSeconds: number,
  targetDurationSeconds: number,
): Promise<Buffer> {
  const tempo = currentDurationSeconds / targetDurationSeconds;

  if (Math.abs(tempo - 1) < 0.01) {
    return wavBuffer;
  }

  // atempo's own valid range is 0.5-100 per ffmpeg's docs -- clamping
  // here rather than letting ffmpeg reject an out-of-range value with a
  // much less obvious error message deep in a subprocess.
  const clampedTempo = Math.min(Math.max(tempo, 0.5), 2.0);

  const { writeFile, readFile, unlink } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { randomUUID } = await import("node:crypto");

  const inputPath = path.join(tmpdir(), `tts-in-${randomUUID()}.wav`);
  const outputPath = path.join(tmpdir(), `tts-out-${randomUUID()}.wav`);

  try {
    await writeFile(inputPath, wavBuffer);

    await runFfmpeg([
      "-y",
      "-i",
      inputPath,
      "-filter:a",
      `atempo=${clampedTempo.toFixed(4)}`,
      "-ar",
      "24000",
      outputPath,
    ]);

    return await readFile(outputPath);
  } finally {
    await unlink(inputPath).catch(() => undefined);
    await unlink(outputPath).catch(() => undefined);
  }
}

/**
 * Muxes narration audio onto a silent video file -- copies the video
 * stream untouched (no re-encode, no quality loss) and adds the audio as
 * a fresh AAC track. Assumes the video has no existing audio (Story
 * mode's Kling clips are confirmed silent by default, see
 * kling-video-creator.ts's own note) -- this is an add, not a
 * replace/duck, so it does not attempt to detect or strip an existing
 * track.
 */
export async function muxAudioOntoVideo(
  videoPath: string,
  audioWavBuffer: Buffer,
  outputPath: string,
): Promise<void> {
  const { writeFile, unlink } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { randomUUID } = await import("node:crypto");

  const audioPath = path.join(tmpdir(), `tts-mux-${randomUUID()}.wav`);

  try {
    await writeFile(audioPath, audioWavBuffer);

    await runFfmpeg([
      "-y",
      "-i",
      videoPath,
      "-i",
      audioPath,
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-shortest",
      outputPath,
    ]);
  } finally {
    await unlink(audioPath).catch(() => undefined);
  }
}
