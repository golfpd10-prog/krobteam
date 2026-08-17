import { saveMediaFile } from "@/lib/media-storage";

// api-singapore.klingai.com, NOT klingapi.com (a completely separate,
// unrelated third-party service with a confusingly similar name -- see
// this project's own exploratory-testing history, 2026-08-16, for the
// DNS dead-end that came from trusting klingapi.com's docs first). This
// account's key comes from kling.ai/dev specifically.
const KLING_API_BASE = "https://api-singapore.klingai.com";

// EVERYTHING in this file is reverse-engineered from live trial-and-error
// against the real API, not from accessible official documentation --
// every fetch attempt against kling.ai's own docs pages returned HTTP 446
// (bot-blocked) throughout this project's testing. Live behavior is the
// only source of truth here, and it can change without a changelog to
// warn us. That's exactly why every request/response boundary below logs
// verbosely on anything unexpected -- a silent failure here is much more
// likely than on Veo's (comparatively) well-documented API, and much
// harder to diagnose after the fact without a paper trail.
const KLING_MODEL = "kling-v3";

// Only "std" is wired/tested -- confirmed live (2026-08-16) that "std" is
// accepted and "standard" is rejected ("mode value 'standard' is
// invalid"), despite third-party aggregator docs suggesting full words.
export type KlingMode = "std";

// There is no `sound: false`-style field -- sending one at all causes a
// generic "Failed to resolve the request body" 400 with no field name
// named, the least helpful error seen from this API. Omitting any
// sound-related field entirely produced a video with NO audio stream at
// all in every real test this session (confirmed via ffprobe) -- which
// happens to be exactly what Story mode wants (narration gets muxed in
// separately), but this is an observed default, not a documented
// contract. If a future Kling API version starts producing audio by
// default with no field to suppress it, this whole assumption breaks --
// see the story route's mux step for what depends on it.

// Docs claim up to 3 reference images per generation -- only 1-2 have
// actually been tested for real (see this file's own header comment).
const MAX_ELEMENTS = 3;

function getApiKey(): string {
  const apiKey = process.env.KLING_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("KLING_API_KEY is not configured");
  }

  return apiKey;
}

type KlingErrorBody = {
  code?: number;
  message?: string;
  request_id?: string;
};

type KlingSubmitResponse = KlingErrorBody & {
  data?: {
    task_id: string;
    task_status: string;
  };
};

type KlingStatusResponse = KlingErrorBody & {
  data?: {
    task_id: string;
    task_status: string;
    task_status_msg?: string;
    task_result?: {
      videos?: { id: string; url: string; duration: string }[];
    };
  };
};

// 15s poll interval -- observed generation time in real testing was
// 2-3.5 minutes for a 15s std clip (noticeably longer than Veo's
// 20-50s), so a tighter interval would just waste calls. 40 attempts
// (10min cap) leaves real headroom above the slowest observed run.
const POLL_INTERVAL_MS = 15_000;
const MAX_POLL_ATTEMPTS = 40;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollTask(
  taskId: string,
  apiKey: string,
): Promise<KlingStatusResponse["data"]> {
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    await sleep(POLL_INTERVAL_MS);

    const response = await fetch(
      `${KLING_API_BASE}/v1/videos/text2video/${taskId}`,
      { headers: { Authorization: `Bearer ${apiKey}` } },
    );

    let body: KlingStatusResponse;

    try {
      body = (await response.json()) as KlingStatusResponse;
    } catch (parseError) {
      // Reverse-engineered API -- an unparseable response body (HTML
      // error page, empty body, etc.) is exactly the kind of silent
      // breakage this file exists to make loud instead. Log the raw
      // status and let the caller see a real error, not a JSON crash.
      console.error(
        `kling-video-creator: status poll for task ${taskId} returned non-JSON (HTTP ${response.status})`,
        parseError,
      );
      throw new Error(
        `Kling status check returned an unparseable response (HTTP ${response.status})`,
      );
    }

    if (!response.ok || (body.code !== undefined && body.code !== 0)) {
      console.error(
        `kling-video-creator: status poll for task ${taskId} failed`,
        JSON.stringify(body),
      );
      throw new Error(
        `Kling status check failed (${body.code ?? response.status}): ${body.message ?? "unknown error"}`,
      );
    }

    const status = body.data?.task_status;

    if (status === "succeed") {
      return body.data;
    }

    if (status === "failed") {
      console.error(
        `kling-video-creator: task ${taskId} failed`,
        JSON.stringify(body.data),
      );
      throw new Error(
        `Kling generation failed: ${body.data?.task_status_msg || "no reason given"}`,
      );
    }

    if (status !== "submitted" && status !== "processing") {
      // Neither a known terminal state nor a known in-progress state --
      // exactly the "API shape changed under us" scenario this file is
      // built to surface loudly rather than loop silently on.
      console.error(
        `kling-video-creator: task ${taskId} returned unrecognized task_status`,
        JSON.stringify(body.data),
      );
    }
  }

  throw new Error(
    `Kling generation did not complete after ${(MAX_POLL_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s (task ${taskId})`,
  );
}

export type GenerateStoryVideoInput = {
  prompt: string;
  negativePrompt: string;
  durationSeconds: number;
  // frontal_image_url per element, referenced in `prompt` as @Element1,
  // @Element2, ... in the same order as this array -- confirmed live,
  // 2026-08-16/17. Capped at MAX_ELEMENTS (3, per what the API's own docs
  // claim -- only 1-2 elements have actually been tested for real).
  elementImageUrls: string[];
  mode?: KlingMode;
  aspectRatio?: "16:9" | "9:16";
  mediaSubdirectory: string;
  filename: string;
};

export type GenerateStoryVideoResult = {
  url: string;
  // Kling's own reported duration (e.g. "15.041"), parsed to a number --
  // read back from the real response rather than assumed to exactly
  // match the requested durationSeconds, since the caller needs the
  // precise figure to fit narration audio to it (see gemini-tts.ts's
  // fitAudioToDuration).
  durationSeconds: number;
};

/**
 * Generates one real video via Kling (api-singapore.klingai.com) and
 * saves it through the same media-storage.ts pipeline every other
 * generator in this app uses -- submit -> poll -> download -> persist.
 * Mirrors veo-video-creator.ts's role for the single-subject path, but
 * for Story mode's multi-character Elements feature, which Veo doesn't
 * support on this account's plain-API key at all (confirmed live,
 * 2026-08-16 -- every image/video/referenceImages input field Veo's docs
 * describe was rejected). Every field/shape here was confirmed against a
 * real live call, not copied from inaccessible docs -- see this file's
 * own header comment.
 */
export async function generateStoryVideoFile(
  input: GenerateStoryVideoInput,
): Promise<GenerateStoryVideoResult> {
  if (input.elementImageUrls.length === 0) {
    throw new Error("generateStoryVideoFile requires at least one element image");
  }

  if (input.elementImageUrls.length > MAX_ELEMENTS) {
    throw new Error(
      `generateStoryVideoFile received ${input.elementImageUrls.length} element images, more than the ${MAX_ELEMENTS} Kling's docs claim to support`,
    );
  }

  const apiKey = getApiKey();

  const submitBody = {
    model_name: KLING_MODEL,
    prompt: input.prompt,
    negative_prompt: input.negativePrompt,
    duration: input.durationSeconds,
    mode: input.mode ?? "std",
    aspect_ratio: input.aspectRatio ?? "16:9",
    elements: input.elementImageUrls.map((url) => ({
      frontal_image_url: url,
    })),
  };

  const submitResponse = await fetch(
    `${KLING_API_BASE}/v1/videos/text2video`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(submitBody),
    },
  );

  let submitResult: KlingSubmitResponse;

  try {
    submitResult = (await submitResponse.json()) as KlingSubmitResponse;
  } catch (parseError) {
    console.error(
      "kling-video-creator: submit returned non-JSON",
      `HTTP ${submitResponse.status}`,
      parseError,
    );
    throw new Error(
      `Kling submit returned an unparseable response (HTTP ${submitResponse.status})`,
    );
  }

  if (
    !submitResponse.ok ||
    (submitResult.code !== undefined && submitResult.code !== 0) ||
    !submitResult.data?.task_id
  ) {
    // Log the full request alongside the error -- reverse-engineered API,
    // so when this breaks (a field renamed, a new required parameter),
    // whoever's debugging needs to see exactly what we sent, not just
    // what came back.
    console.error(
      "kling-video-creator: submit rejected",
      JSON.stringify({ request: submitBody, response: submitResult }),
    );
    throw new Error(
      `Kling request rejected (${submitResult.code ?? submitResponse.status}): ${submitResult.message ?? "unknown error"}`,
    );
  }

  const taskData = await pollTask(submitResult.data.task_id, apiKey);
  const video = taskData?.task_result?.videos?.[0];

  if (!video?.url) {
    console.error(
      `kling-video-creator: task ${submitResult.data.task_id} succeeded with no video in result`,
      JSON.stringify(taskData),
    );
    throw new Error("Kling reported success but returned no video file");
  }

  const downloadResponse = await fetch(video.url);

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

  const parsedDuration = Number(video.duration);

  return {
    url: saved.url,
    durationSeconds: Number.isFinite(parsedDuration)
      ? parsedDuration
      : input.durationSeconds,
  };
}
