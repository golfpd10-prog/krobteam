import { saveMediaFile } from "@/lib/media-storage";

// Plain Gemini API (generativelanguage.googleapis.com), not Vertex AI --
// confirmed live (2026-08-15) that GEMINI_API_KEY alone has direct access
// to Veo 3.1 via `models.list`, no GCP project/billing console needed.
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

// Only the tier actually wired up and tested end-to-end (2026-08-15) --
// "fast" is the Owner-chosen default for seller-facing content (best
// quality/cost balance). Kept as a type union rather than a bare string so
// a future lite/standard toggle is a type change here, not a rewrite of
// every call site -- see runVeoVideoGeneration's `model` parameter.
export type VeoModelTier = "lite" | "fast" | "standard";

const VEO_MODEL_BY_TIER: Record<VeoModelTier, string> = {
  lite: "veo-3.1-lite-generate-preview",
  fast: "veo-3.1-fast-generate-preview",
  standard: "veo-3.1-generate-preview",
};

// Veo 3.1's own hard limit, confirmed live: `durationSeconds` outside
// 4-8 gets a 400 ("out of bound... between 4 and 8, inclusive") before any
// generation starts, no charge. Longer clips need Veo's separate "extend
// video" chaining (feed the previous clip back in as the `video` input) --
// not implemented here since that flow is Vertex-AI-documented only, still
// unverified against the plain Gemini API this app uses, and every
// verification call costs real money. StudioCreateWizard.tsx's 15s/30s
// duration options stay disabled in the UI until that's built and tested
// for real, same "don't ship what wasn't verified" rule Phase 1 was run
// under in the first place.
export const VEO_MIN_DURATION_SECONDS = 4;
export const VEO_MAX_DURATION_SECONDS = 8;

function getApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  return apiKey;
}

type PredictLongRunningResponse = {
  name?: string;
  error?: { code: number; message: string; status: string };
};

// Live-confirmed shape (2026-08-15), NOT the "projects/*/locations/*/
// operations/*" path Google's own written docs implied for this endpoint
// -- the plain Gemini API returns "models/{model}/operations/{id}" here,
// consistent with `name` from the kickoff call. Docs and live behavior
// disagreed twice in the same Phase 1 pass (see the numberOfVideos 400
// too) -- this type follows only what was actually observed.
type OperationStatusResponse = {
  name: string;
  done?: boolean;
  error?: { code: number; message: string };
  response?: {
    generateVideoResponse?: {
      generatedSamples?: { video?: { uri?: string } }[];
      // Veo's content-safety filter can complete a job with zero samples
      // instead of an error -- raiMediaFilteredReasons (Vertex naming,
      // unconfirmed field name on the plain API) is read defensively
      // below rather than assumed.
      raiMediaFilteredReasons?: string[];
    };
  };
};

// 10s poll interval matches what Phase 1 verified live (job completed in
// 2-5 polls, ~20-50s observed twice for an 8s Fast clip). 30 polls (5min
// cap) leaves real headroom above that before giving up -- long enough to
// not falsely fail a slow generation, short enough that a stuck job
// doesn't hang a chat request indefinitely.
const POLL_INTERVAL_MS = 10_000;
const MAX_POLL_ATTEMPTS = 30;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollOperation(
  operationName: string,
  apiKey: string,
): Promise<OperationStatusResponse> {
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    await sleep(POLL_INTERVAL_MS);

    const response = await fetch(`${GEMINI_API_BASE}/${operationName}`, {
      headers: { "x-goog-api-key": apiKey },
    });

    const body = (await response.json()) as OperationStatusResponse;

    if (body.error) {
      throw new Error(
        `Veo generation failed (${body.error.code}): ${body.error.message}`,
      );
    }

    if (body.done) {
      return body;
    }
  }

  throw new Error(
    `Veo generation did not complete after ${(MAX_POLL_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s`,
  );
}

// Best-effort only -- Google's Files API already expires generated videos
// after 48h on its own (confirmed live, `expirationTime` in the file
// metadata), so a failed delete here just means Google cleans it up a
// little later, not a leak our own storage has to account for. Never
// blocks the caller: the video is already safely saved via saveMediaFile
// by the time this runs.
async function deleteRemoteFile(
  fileUri: string,
  apiKey: string,
): Promise<void> {
  try {
    const filePath = fileUri
      .replace(GEMINI_API_BASE, "")
      .replace(/:download\?alt=media$/, "")
      .replace(/^\//, "");

    await fetch(`${GEMINI_API_BASE}/${filePath}`, {
      method: "DELETE",
      headers: { "x-goog-api-key": apiKey },
    });
  } catch (error) {
    console.error("veo-video-creator: failed to delete remote file", error);
  }
}

export type GenerateVideoInput = {
  prompt: string;
  durationSeconds: number;
  // Defaults to "fast" -- the only tier wired/tested (see VeoModelTier's
  // own comment). Kept as a parameter (not hardcoded inline below) so
  // lite/standard only ever need a caller change, never touching this
  // function, once they're wired up for real.
  model?: VeoModelTier;
  aspectRatio?: "16:9" | "9:16";
  mediaSubdirectory: string;
  filename: string;
};

export type GenerateVideoResult = {
  url: string;
};

/**
 * Generates one real video via Veo (Gemini API, not Vertex AI) and saves
 * it through the same media-storage.ts pipeline image-creator.ts uses for
 * images -- kickoff -> poll -> download -> persist -> best-effort remote
 * cleanup. Mirrors generateImageAssetFile's role in image-creator.ts, but
 * for video: this is the function whose absence (fetchLazadaOrderDocument,
 * a different feature entirely, see the earlier build-break report) is
 * exactly the failure mode this file exists to avoid repeating -- every
 * field/endpoint/shape below was confirmed against a real live call before
 * being written here, not copied from Google's docs verbatim (see
 * VEO_MODEL_BY_TIER and OperationStatusResponse's own comments for the two
 * places docs and live behavior actually disagreed).
 */
export async function generateVideoAssetFile(
  input: GenerateVideoInput,
): Promise<GenerateVideoResult> {
  const durationSeconds = Math.min(
    Math.max(input.durationSeconds, VEO_MIN_DURATION_SECONDS),
    VEO_MAX_DURATION_SECONDS,
  );

  const apiKey = getApiKey();
  const model = VEO_MODEL_BY_TIER[input.model ?? "fast"];

  const kickoff = await fetch(
    `${GEMINI_API_BASE}/models/${model}:predictLongRunning`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        instances: [{ prompt: input.prompt }],
        // No `numberOfVideos` -- confirmed live (2026-08-15) that this
        // model rejects it outright ("isn't supported by this model"),
        // despite Google's own docs listing it as a valid parameter.
        parameters: {
          aspectRatio: input.aspectRatio ?? "16:9",
          resolution: "720p",
          durationSeconds,
        },
      }),
    },
  );

  const kickoffBody = (await kickoff.json()) as PredictLongRunningResponse;

  if (kickoffBody.error || !kickoffBody.name) {
    throw new Error(
      kickoffBody.error
        ? `Veo request rejected (${kickoffBody.error.code}): ${kickoffBody.error.message}`
        : "Veo did not return an operation name",
    );
  }

  const finished = await pollOperation(kickoffBody.name, apiKey);

  const sample =
    finished.response?.generateVideoResponse?.generatedSamples?.[0];
  const videoUri = sample?.video?.uri;

  if (!videoUri) {
    const filteredReasons =
      finished.response?.generateVideoResponse?.raiMediaFilteredReasons;

    throw new Error(
      filteredReasons && filteredReasons.length > 0
        ? `Veo did not generate a video (content filtered: ${filteredReasons.join(", ")})`
        : "Veo did not return a video file",
    );
  }

  const downloadResponse = await fetch(videoUri, {
    headers: { "x-goog-api-key": apiKey },
  });

  if (!downloadResponse.ok) {
    throw new Error(
      `Failed to download generated video (HTTP ${downloadResponse.status})`,
    );
  }

  const arrayBuffer = await downloadResponse.arrayBuffer();

  const saved = await saveMediaFile({
    subdirectory: input.mediaSubdirectory,
    filename: input.filename,
    data: Buffer.from(arrayBuffer),
  });

  await deleteRemoteFile(videoUri, apiKey);

  return { url: saved.url };
}
