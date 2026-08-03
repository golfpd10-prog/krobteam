import type {
  ContentStrategistStrategyBrief,
} from "@/lib/content-strategist";
import type {
  ContentWriterItem,
  ContentWriterOutput,
} from "@/lib/content-writer";
import { getMarketingEmployee } from "@/lib/employee-registry";
import { saveMediaFile } from "@/lib/media-storage";
import type {
  MarketingExecutionStep,
  MarketingManagerAnalysis,
} from "@/lib/marketing-manager";
import {
  getOpenAIClient,
  routeChatCompletion,
} from "@/lib/provider-router";
import {
  reviewGeneratedImage,
  type ImageQaOutput,
} from "@/lib/qa-image-reviewer";

const DEFAULT_MODEL = "gpt-4.1-mini";
// gpt-image-1 -- the sole option when this pipeline was first built --
// reliably fell back to a plain "photo with text stamped on top" even with
// a fully detailed poster-style prompt (see enhanceImagePromptForPoster
// below); side-by-side testing against gpt-image-2 with the *same*
// enhanced prompt produced a real layered poster design (ribbon banners,
// circular price badges, decorative border, icon row) on the first try.
// The gap the Owner flagged was the underlying model's design capability,
// not just prompt wording.
const IMAGE_GENERATION_MODEL = "gpt-image-2";

// Dedicated model for the prompt-enhancement pass below -- the planning
// step's own model (DEFAULT_MODEL, a "mini" model by default) is busy
// filling out a 15-field strict JSON schema in one shot; asking it to also
// write rich, professional poster-copy inside one of those fields
// consistently lost the fight (see AGENTS.md bug report comparing to
// ChatGPT web, which always runs a separate rewrite pass through a
// stronger chat model before its own image model). A plain-text,
// single-purpose call to a stronger model reliably does better.
const IMAGE_PROMPT_ENHANCER_MODEL = "gpt-4o";

type GptImageSize = "1024x1024" | "1024x1536" | "1536x1024";

/**
 * gpt-image-1 only accepts these 3 fixed sizes (plus "auto", which lets the
 * model pick -- not used here since the Image Creator's own `aspectRatio`
 * plan already picked one for a reason, e.g. "เหมาะกับ Facebook" feed vs
 * story). Maps the free-text plan value (whatever ratio the LLM wrote, e.g.
 * "1:1", "4:5", "9:16") onto the closest real option instead of trusting it
 * to already be one of the 3.
 */
function mapAspectRatioToImageSize(
  aspectRatio: string,
): GptImageSize {
  const normalized = aspectRatio
    .toLowerCase()
    .replace(/\s+/g, "");

  const match = normalized.match(
    /(\d+(?:\.\d+)?)[:x](\d+(?:\.\d+)?)/,
  );

  if (!match) {
    return "1024x1024";
  }

  const width = Number(match[1]);
  const height = Number(match[2]);

  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return "1024x1024";
  }

  const ratio = width / height;

  if (ratio > 1.05) {
    return "1536x1024";
  }

  if (ratio < 0.95) {
    return "1024x1536";
  }

  return "1024x1024";
}

/**
 * Rewrites the planning step's short imagePrompt into a detailed,
 * professional ad/poster prompt before it ever reaches gpt-image-1 --
 * layout, typography, badge/ribbon treatment for price/headline text,
 * decorative elements, poster-style composition instead of "photo with
 * text stamped on top". This is the step ChatGPT's own web image tool
 * always runs (rewriting the user's short prompt through a chat model)
 * that this pipeline was skipping, calling gpt-image-1 with the raw
 * planning-step prompt directly (see AGENTS.md bug report: side-by-side
 * against ChatGPT web with the same short prompt, this pipeline's output
 * read as a plain photo, ChatGPT's read as a real designed ad).
 * Falls back to the original prompt (not thrown) if the rewrite fails or
 * comes back empty -- a worse prompt still beats no image at all.
 */
export async function enhanceImagePromptForPoster(input: {
  tenantId?: number | null;
  basePrompt: string;
  textOverlay: string | null;
  title: string;
  visualConcept: string;
  subject: string;
  environment: string;
  mood: string;
  aspectRatio: string;
  // A reference photo the caller attached (e.g. KrobStudio's chat
  // paperclip upload) -- gpt-image-2's own generate() call has no
  // image-input parameter (see generateImageAssetFile's own comment on
  // this), so this is the only point in the pipeline that can actually
  // "see" it: folded in here as a vision input to IMAGE_PROMPT_ENHANCER_MODEL
  // (gpt-4o, vision-capable) so the rewritten text prompt describes/
  // incorporates what's in the photo, not because the image itself ever
  // reaches the image-generation call.
  referenceImage?: { base64: string; mimeType: string } | null;
}): Promise<string> {
  try {
    const completion = await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "image_creator",
      model: IMAGE_PROMPT_ENHANCER_MODEL,
      temperature: 0.7,
      messages: [
        {
          role: "system",
          content: [
            "You are an expert AI image prompt engineer specializing in professional advertising/promotional poster images for social media posts -- not plain product photography.",
            "You receive a short, rough image brief and rewrite it into one detailed, professional prompt ready to send directly to an image generation model.",
            "",
            "Rules:",
            "- This is an advertising poster for a sales/promotional post, not a plain product photo. Design it like a professional graphic designer's ad, not a photo with text pasted over it.",
            "- If a headline/sub-headline/price text is given below, describe exactly how it's laid out: large, bold, high-contrast typography (numbers especially large for a price); a clear badge/ribbon/tag shape behind or around the price/discount text, not floating loosely on the photo; readable, modern Thai typography if the text is Thai.",
            "- Describe decorative elements appropriate to the product/mood (ribbons, stars, decorative frames, dynamic lines, subtle patterns or halftone) that reinforce a promotional feel.",
            "- Describe a layered poster composition (product as the clear focal point, text/badges as a distinctly designed layer on top), not a flat single-layer photo.",
            "- Explicitly state that every text block, badge, ribbon, and decorative element must sit with comfortable margin fully inside the canvas -- nothing touching or extending past the image edges/corners, since this gets cropped when displayed.",
            "- Keep the original product, scene, and mood intent from the brief below -- never invent a different product, price, or detail not present in it.",
            "- Never mention any AI model or provider name.",
            "- Respond in English (image models follow English prompts most reliably) except any text that must literally appear rendered in the image (headline/sub-headline/price) -- write that exact text in its original language, in quotes, exactly as given.",
            "- Respond with only the rewritten prompt itself. No preamble, no 'Prompt:' prefix, no wrapping quotes around the whole thing.",
            ...(input.referenceImage
              ? [
                  "- A reference photo is attached below. Describe its relevant subject/composition/color/style details explicitly in the rewritten prompt so the image model (which never sees the photo itself) can approximate them -- do not just say 'like the reference image'.",
                ]
              : []),
          ].join("\n"),
        },
        {
          role: "user",
          content: input.referenceImage
            ? [
                {
                  type: "text" as const,
                  text: [
                    `Title: ${input.title}`,
                    `Visual concept: ${input.visualConcept}`,
                    `Subject: ${input.subject}`,
                    `Environment: ${input.environment}`,
                    `Mood: ${input.mood}`,
                    `Target aspect ratio: ${input.aspectRatio}`,
                    input.textOverlay
                      ? `Text that must appear in the image: "${input.textOverlay}"`
                      : "No text overlay required for this one.",
                    "",
                    "Original short image brief to rewrite:",
                    input.basePrompt,
                  ].join("\n"),
                },
                {
                  type: "image" as const,
                  imageBase64: input.referenceImage.base64,
                  mimeType: input.referenceImage.mimeType,
                  detail: "high" as const,
                },
              ]
            : [
                `Title: ${input.title}`,
                `Visual concept: ${input.visualConcept}`,
                `Subject: ${input.subject}`,
                `Environment: ${input.environment}`,
                `Mood: ${input.mood}`,
                `Target aspect ratio: ${input.aspectRatio}`,
                input.textOverlay
                  ? `Text that must appear in the image: "${input.textOverlay}"`
                  : "No text overlay required for this one.",
                "",
                "Original short image brief to rewrite:",
                input.basePrompt,
              ].join("\n"),
        },
      ],
    });

    return completion.content?.trim() || input.basePrompt;
  } catch {
    return input.basePrompt;
  }
}

/**
 * Generates the actual image file for one Image Asset plan via gpt-image-1
 * and saves it through the same media-storage.ts pipeline chat
 * attachments/uploads already use, returning the /media/... URL to persist
 * onto the asset. gpt-image-1 always returns base64 (no `url` response
 * format, unlike DALL-E) -- see node_modules/openai's Images resource
 * types. Negative-prompt guidance is folded into the main prompt text
 * since the Images API has no separate negative-prompt parameter.
 */
export async function generateImageAssetFile(input: {
  tenantId?: number | null;
  workflowId?: number;
  // Overrides the marketing/{workflowId}/images default below -- callers
  // outside the Marketing Workflow (e.g. KrobStudio, which has no
  // workflowId at all) pass their own storage path instead of a fake
  // workflowId. Marketing Workflow callers never set this, so their
  // existing on-disk path stays byte-for-byte unchanged.
  mediaSubdirectory?: string;
  // See enhanceImagePromptForPoster's own comment -- this never reaches
  // the image-generation call itself, only the prompt-rewrite step.
  referenceImage?: { base64: string; mimeType: string } | null;
  asset: Pick<
    ImageAssetPlan,
    | "sequence"
    | "imagePrompt"
    | "negativePrompt"
    | "aspectRatio"
    | "textOverlay"
    | "title"
    | "visualConcept"
    | "subject"
    | "environment"
    | "mood"
  >;
  // Folded in verbatim after the enhanced prompt -- used for the single
  // vision-QA-triggered retry (see generateAndReviewImageAsset), which
  // needs the *exact* factual fix applied, not re-run through the creative
  // rewrite pass a second time.
  extraInstructions?: string;
}): Promise<{ url: string; base64: string }> {
  if (
    input.mediaSubdirectory === undefined &&
    input.workflowId === undefined
  ) {
    throw new Error(
      "generateImageAssetFile requires either workflowId or mediaSubdirectory",
    );
  }

  const client = getOpenAIClient();

  const enhancedPrompt = await enhanceImagePromptForPoster({
    tenantId: input.tenantId,
    basePrompt: input.asset.imagePrompt,
    textOverlay: input.asset.textOverlay,
    title: input.asset.title,
    visualConcept: input.asset.visualConcept,
    referenceImage: input.referenceImage,
    subject: input.asset.subject,
    environment: input.asset.environment,
    mood: input.asset.mood,
    aspectRatio: input.asset.aspectRatio,
  });

  const promptWithFix = input.extraInstructions
    ? `${enhancedPrompt}\n\nRequired correction: ${input.extraInstructions}`
    : enhancedPrompt;

  const prompt = input.asset.negativePrompt
    ? `${promptWithFix}\n\nAvoid: ${input.asset.negativePrompt}`
    : promptWithFix;

  // Explicit "high" rather than "auto" -- auto lets the model pick a lower
  // internal quality tier on its own when it judges the prompt "simple
  // enough", which is exactly the wrong call for something meant to be
  // posted as a real ad. Costs more (and takes longer) per image; that's
  // the right trade for content the Owner is about to publish.
  //
  // maxRetries/timeout explicit rather than the SDK's defaults (2 retries,
  // 10-minute-per-attempt timeout, retried on timeout too per the SDK's own
  // docs -- unbounded worst case). A 90s cap was tried first on the theory
  // that the multi-minute waits seen in testing were a hidden SDK retry;
  // live testing immediately disproved that -- a single gpt-image-2 "high"
  // quality call genuinely takes up to ~200s on its own (confirmed against
  // this app's own step timing: 170-216s single-attempt durations), so 90s
  // was timing out completely normal requests and failing the whole step.
  // 240s covers the observed range with real headroom; one retry still
  // bounds the worst case (~8 min) far below the SDK's unbounded default.
  const response = await client.images.generate(
    {
      model: IMAGE_GENERATION_MODEL,
      prompt,
      size: mapAspectRatioToImageSize(input.asset.aspectRatio),
      quality: "high",
      n: 1,
    },
    { maxRetries: 1, timeout: 240000 },
  );

  const base64 = response.data?.[0]?.b64_json;

  if (!base64) {
    throw new Error(
      "GPT Image did not return image data",
    );
  }

  const saved = await saveMediaFile({
    subdirectory:
      input.mediaSubdirectory ??
      `marketing/${input.workflowId}/images`,
    filename: `image-${input.asset.sequence}.png`,
    data: Buffer.from(base64, "base64"),
  });

  return { url: saved.url, base64 };
}

/**
 * Generates one image and runs it through the single vision-capable QA
 * check (see qa-image-reviewer.ts), retrying the generation itself exactly
 * once if that check finds a "factual" problem (wrong price/product/date,
 * missing required text, visibly corrupted) -- never more than that, and
 * never for "aesthetic" issues (those pass through with a note, by design;
 * see reviewGeneratedImage). This replaces the old arrangement where each
 * of the 3 downstream ด่าน gates could *also* independently bounce the
 * image back for a redo with no shared cap across them.
 */
export async function generateAndReviewImageAsset(input: {
  tenantId?: number | null;
  workflowId?: number;
  mediaSubdirectory?: string;
  referenceImage?: { base64: string; mimeType: string } | null;
  requestText: string;
  contentCaption: string;
  asset: Pick<
    ImageAssetPlan,
    | "sequence"
    | "imagePrompt"
    | "negativePrompt"
    | "aspectRatio"
    | "textOverlay"
    | "title"
    | "visualConcept"
    | "subject"
    | "environment"
    | "mood"
  >;
}): Promise<{
  imageUrl: string;
  qaReport: ImageQaOutput;
  attempts: number;
}> {
  const first = await generateImageAssetFile({
    tenantId: input.tenantId,
    workflowId: input.workflowId,
    mediaSubdirectory: input.mediaSubdirectory,
    referenceImage: input.referenceImage,
    asset: input.asset,
  });

  const firstReview = await reviewGeneratedImage({
    tenantId: input.tenantId,
    imageBase64: first.base64,
    mimeType: "image/png",
    title: input.asset.title,
    visualConcept: input.asset.visualConcept,
    textOverlay: input.asset.textOverlay,
    requestText: input.requestText,
    contentCaption: input.contentCaption,
    aspectRatio: input.asset.aspectRatio,
    isRetry: false,
    previousIssues: [],
  });

  if (firstReview.output.passed) {
    return {
      imageUrl: first.url,
      qaReport: firstReview.output,
      attempts: 1,
    };
  }

  // One retry only, and only because the first attempt failed on a
  // "factual" ground (parseImageQaResponse already guarantees passed:false
  // only ever pairs with severity: "factual" and a non-empty
  // fixInstructions -- see qa-image-reviewer.ts).
  const second = await generateImageAssetFile({
    tenantId: input.tenantId,
    workflowId: input.workflowId,
    mediaSubdirectory: input.mediaSubdirectory,
    referenceImage: input.referenceImage,
    asset: input.asset,
    extraInstructions: firstReview.output.fixInstructions ?? undefined,
  });

  const secondReview = await reviewGeneratedImage({
    tenantId: input.tenantId,
    imageBase64: second.base64,
    mimeType: "image/png",
    title: input.asset.title,
    visualConcept: input.asset.visualConcept,
    textOverlay: input.asset.textOverlay,
    requestText: input.requestText,
    contentCaption: input.contentCaption,
    aspectRatio: input.asset.aspectRatio,
    isRetry: true,
    previousIssues: firstReview.output.issues,
  });

  return {
    imageUrl: second.url,
    qaReport: secondReview.output,
    attempts: 2,
  };
}

export type ImageCreatorInput = {
  tenantId?: number | null;
  // Needed to namespace generated image files under media-storage.ts --
  // see generateImageAssetFile.
  workflowId: number;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  executionStep: MarketingExecutionStep;
  strategyBrief: ContentStrategistStrategyBrief;
  contentWriterOutput: ContentWriterOutput;
  // Set only when the QA pipeline (เหนือ/พลอย/มะลิ) bounced this step back
  // for a redo -- appended to the prompt so the regenerated output actually
  // addresses what the gate flagged.
  revisionFeedback?: string;
};

export type ImageAssetPlan = {
  sequence: number;
  contentSequence: number;
  title: string;
  objective: string;
  visualConcept: string;
  composition: string;
  subject: string;
  environment: string;
  cameraDirection: string;
  lighting: string;
  mood: string;
  brandDirection: string;
  textOverlay: string | null;
  aspectRatio: string;
  imagePrompt: string;
  negativePrompt: string;
  qualityChecklist: string[];
  // The real generated file's /media/... URL (see generateImageAssetFile),
  // null only if generation itself is what's missing -- parseImageAsset
  // never reads this back off a raw LLM response (the planning call has no
  // opinion on it), it's populated after the fact by runImageCreator.
  imageUrl: string | null;
};

export type ImageCreatorOutput = {
  creativeDirection: string;
  assets: ImageAssetPlan[];
  publisherReviewNotes: string[];
  assumptions: string[];
  missingInformation: string[];
};

export type ImageCreatorResult = {
  employee: {
    key: "image_creator";
    name: string;
    role: string;
  };
  task: {
    step: number;
    title: string;
    purpose: string;
  };
  output: ImageCreatorOutput;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
  // Non-null when any asset still failed the vision QA check's "factual"
  // bar after its one allowed retry (2 generations total) -- the caller
  // (marketing-workflow.ts) must escalate straight to the Owner instead of
  // proceeding into the normal ด่านที่ 1-2-3 pipeline, and never attempt a
  // 3rd generation. See AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS.
  qaEscalation: { reason: string } | null;
  // One line per asset, e.g. "Asset 1 (ผ่าน): ...summary...". Passed
  // through to the 3 ด่าน gates as read-only context (see
  // QaGateReviewInput.imageQaSummary) -- they can no longer see the image
  // or trigger a regeneration themselves, this is the only signal they get
  // about image quality.
  imageQaSummary: string | null;
};

const IMAGE_ASSET_JSON_SCHEMA = {
  type: "object",
  properties: {
    sequence: {
      type: "integer",
    },
    contentSequence: {
      type: "integer",
    },
    title: {
      type: "string",
    },
    objective: {
      type: "string",
    },
    visualConcept: {
      type: "string",
    },
    composition: {
      type: "string",
    },
    subject: {
      type: "string",
    },
    environment: {
      type: "string",
    },
    cameraDirection: {
      type: "string",
    },
    lighting: {
      type: "string",
    },
    mood: {
      type: "string",
    },
    brandDirection: {
      type: "string",
    },
    textOverlay: {
      type: ["string", "null"],
    },
    aspectRatio: {
      type: "string",
    },
    imagePrompt: {
      type: "string",
    },
    negativePrompt: {
      type: "string",
    },
    qualityChecklist: {
      type: "array",
      items: {
        type: "string",
      },
    },
  },
  required: [
    "sequence",
    "contentSequence",
    "title",
    "objective",
    "visualConcept",
    "composition",
    "subject",
    "environment",
    "cameraDirection",
    "lighting",
    "mood",
    "brandDirection",
    "textOverlay",
    "aspectRatio",
    "imagePrompt",
    "negativePrompt",
    "qualityChecklist",
  ],
  additionalProperties: false,
} as const;

const IMAGE_CREATOR_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    creativeDirection: {
      type: "string",
    },
    assets: {
      type: "array",
      items: IMAGE_ASSET_JSON_SCHEMA,
    },
    publisherReviewNotes: {
      type: "array",
      items: {
        type: "string",
      },
    },
    assumptions: {
      type: "array",
      items: {
        type: "string",
      },
    },
    missingInformation: {
      type: "array",
      items: {
        type: "string",
      },
    },
  },
  required: [
    "creativeDirection",
    "assets",
    "publisherReviewNotes",
    "assumptions",
    "missingInformation",
  ],
  additionalProperties: false,
} as const;

function parseString(
  value: unknown,
  fieldName: string,
): string {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(
      `Image Creator response field ${fieldName} was invalid`,
    );
  }

  return value.trim();
}

function parseNullableString(
  value: unknown,
  fieldName: string,
): string | null {
  if (value === null) {
    return null;
  }

  return parseString(value, fieldName);
}

function parseStringArray(
  value: unknown,
  fieldName: string,
): string[] {
  if (!Array.isArray(value)) {
    throw new Error(
      `Image Creator response field ${fieldName} was not an array`,
    );
  }

  return value.map((item, index) =>
    parseString(
      item,
      `${fieldName}[${index}]`,
    ),
  );
}

function parsePositiveInteger(
  value: unknown,
  fieldName: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    throw new Error(
      `Image Creator response field ${fieldName} was invalid`,
    );
  }

  return value;
}

function parseImageAsset(
  rawAsset: unknown,
  fieldPrefix: string,
): ImageAssetPlan {
  if (
    typeof rawAsset !== "object" ||
    rawAsset === null
  ) {
    throw new Error(
      `Image Creator ${fieldPrefix} was invalid`,
    );
  }

  const asset =
    rawAsset as Record<string, unknown>;

  return {
    sequence: parsePositiveInteger(
      asset.sequence,
      `${fieldPrefix}.sequence`,
    ),
    contentSequence: parsePositiveInteger(
      asset.contentSequence,
      `${fieldPrefix}.contentSequence`,
    ),
    title: parseString(
      asset.title,
      `${fieldPrefix}.title`,
    ),
    objective: parseString(
      asset.objective,
      `${fieldPrefix}.objective`,
    ),
    visualConcept: parseString(
      asset.visualConcept,
      `${fieldPrefix}.visualConcept`,
    ),
    composition: parseString(
      asset.composition,
      `${fieldPrefix}.composition`,
    ),
    subject: parseString(
      asset.subject,
      `${fieldPrefix}.subject`,
    ),
    environment: parseString(
      asset.environment,
      `${fieldPrefix}.environment`,
    ),
    cameraDirection: parseString(
      asset.cameraDirection,
      `${fieldPrefix}.cameraDirection`,
    ),
    lighting: parseString(
      asset.lighting,
      `${fieldPrefix}.lighting`,
    ),
    mood: parseString(
      asset.mood,
      `${fieldPrefix}.mood`,
    ),
    brandDirection: parseString(
      asset.brandDirection,
      `${fieldPrefix}.brandDirection`,
    ),
    textOverlay: parseNullableString(
      asset.textOverlay,
      `${fieldPrefix}.textOverlay`,
    ),
    aspectRatio: parseString(
      asset.aspectRatio,
      `${fieldPrefix}.aspectRatio`,
    ),
    imagePrompt: parseString(
      asset.imagePrompt,
      `${fieldPrefix}.imagePrompt`,
    ),
    negativePrompt: parseString(
      asset.negativePrompt,
      `${fieldPrefix}.negativePrompt`,
    ),
    qualityChecklist: parseStringArray(
      asset.qualityChecklist,
      `${fieldPrefix}.qualityChecklist`,
    ),
    imageUrl: null,
  };
}

function parseImageCreatorResponse(
  raw: string,
): ImageCreatorOutput {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Image Creator did not return valid JSON",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Image Creator response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  if (!Array.isArray(candidate.assets)) {
    throw new Error(
      "Image Creator response field assets was not an array",
    );
  }

  const assets = candidate.assets.map(
    (rawAsset, index): ImageAssetPlan =>
      parseImageAsset(rawAsset, `assets[${index}]`),
  );

  if (assets.length === 0) {
    throw new Error(
      "Image Creator returned no image assets",
    );
  }

  return {
    creativeDirection: parseString(
      candidate.creativeDirection,
      "creativeDirection",
    ),
    assets,
    publisherReviewNotes: parseStringArray(
      candidate.publisherReviewNotes,
      "publisherReviewNotes",
    ),
    assumptions: parseStringArray(
      candidate.assumptions,
      "assumptions",
    ),
    missingInformation: parseStringArray(
      candidate.missingInformation,
      "missingInformation",
    ),
  };
}

export async function runImageCreator(
  input: ImageCreatorInput,
): Promise<ImageCreatorResult> {
  if (
    input.executionStep.assignedEmployeeKey !==
    "image_creator"
  ) {
    throw new Error(
      "Execution step is not assigned to Image Creator",
    );
  }

  const employee =
    getMarketingEmployee("image_creator");

  if (!employee.active) {
    throw new Error(
      "Image Creator is inactive",
    );
  }

  const imageContentItems =
    input.contentWriterOutput.contentItems.filter(
      (item) =>
        item.imageDirection !== null ||
        item.format
          .toLowerCase()
          .includes("image") ||
        item.format.includes("ภาพ"),
    );

  if (imageContentItems.length === 0) {
    throw new Error(
      "No image content items were provided to Image Creator",
    );
  }

  const model =
    process.env.IMAGE_CREATOR_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion =
    await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "image_creator",
      model,
      temperature: 0.3,
      responseFormat: {
        type: "json_schema",
        jsonSchema: {
          name: "image_creator_output",
          strict: true,
          schema:
            IMAGE_CREATOR_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือ Image Creator ของ Marketing Department ใน KrobTeam",
            "คุณรับ Strategy Brief จาก Content Strategist และ Content Package จาก Content Writer",
            "หน้าที่ของคุณคือสร้าง Image Brief และ Image Prompt สำหรับแต่ละชิ้นงานที่ต้องใช้ภาพ",
            "",
            "กฎสำคัญ:",
            "- สร้าง asset เฉพาะ Content Item ที่ต้องใช้ภาพ",
            "- ห้ามแต่งรายละเอียดสินค้า โลโก้ สีแบรนด์ บรรจุภัณฑ์ ราคา หรือคุณสมบัติที่ไม่มีข้อมูล -- ใส่ราคาในภาพได้ก็ต่อเมื่อมีราคาจริงระบุอยู่ใน Original Owner Request, Strategy Brief หรือ Content Item เท่านั้น ห้ามคิดราคาขึ้นเองเด็ดขาด",
            "- หากไม่มีข้อมูลแบรนด์ ให้ใช้แนวทางกลางและบันทึกใน missingInformation",
            "- พิจารณาก่อนว่า Content Item นี้เป็นเนื้อหาขายของ/โปรโมชั่น (มี callToAction ชัดเจน, funnelStage ท้ายๆ, หรือกระตุ้นให้ซื้อ/สั่ง) หรือเป็นเนื้อหาสร้างการรับรู้แบรนด์ทั่วไป",
            "  - ถ้าเป็นเนื้อหาขายของ/โปรโมชั่น: ภาพต้องใช้งานเป็นภาพโฆษณาได้จริง ไม่ใช่แค่ภาพสวยๆ -- ต้องมี headline สั้นกระชับ (ดึงจาก Hook หรือ CTA), sub-headline ถ้าช่วยขยายความได้ และราคา/โปรโมชั่นถ้ามีข้อมูลจริง ใส่เป็น textOverlay และอธิบายใน imagePrompt ว่าจะวางข้อความเหล่านี้ตรงไหนของภาพให้อ่านชัดเจน ไม่บังสินค้า/ตัวแบบ",
            "  - ถ้าเป็นเนื้อหาสร้างการรับรู้แบรนด์ทั่วไป: textOverlay เป็น null ได้ตามปกติ",
            "- Image Prompt ต้องอธิบาย visual concept, subject, environment, composition, lighting, mood, camera direction และตำแหน่ง/สไตล์ตัวอักษรของ textOverlay (ถ้ามี) ให้ Image Generation Model วาดข้อความได้ชัดเจนอ่านออก",
            "- ห้ามระบุชื่อ AI Model หรือ Provider",
            "- ห้ามอ้างว่าได้สร้างภาพจริง เพราะขั้นนี้สร้างเฉพาะแผนและ Prompt",
            "- aspectRatio ต้องเหมาะกับ Facebook",
            "- negativePrompt ต้องช่วยลดข้อความผิด รูปร่างผิด โลโก้ปลอม ภาพเบลอ และองค์ประกอบผิดธรรมชาติ",
            "- ตอบเป็นภาษาไทย แต่ imagePrompt และ negativePrompt สามารถเป็นภาษาอังกฤษเพื่อพร้อมส่งให้ Capability Layer -- ถ้ามี textOverlay เป็นภาษาไทย ให้เขียนข้อความ Thai นั้นตรงตัวใน imagePrompt (ในเครื่องหมายคำพูด) ไม่ต้องแปลเป็นอังกฤษ",
          ].join("\n"),
        },
        {
          role: "user",
          content: [
            "Original Owner Request:",
            input.requestText,
            "",
            "Manager Analysis:",
            JSON.stringify(
              input.managerAnalysis,
              null,
              2,
            ),
            "",
            "Assigned Execution Step:",
            JSON.stringify(
              {
                step: input.executionStep.step,
                title: input.executionStep.title,
                purpose:
                  input.executionStep.purpose,
              },
              null,
              2,
            ),
            "",
            "Strategy Brief:",
            JSON.stringify(
              input.strategyBrief,
              null,
              2,
            ),
            "",
            "Image Content Items:",
            JSON.stringify(
              imageContentItems,
              null,
              2,
            ),
            "",
            "Image Handoff Notes:",
            JSON.stringify(
              input.contentWriterOutput
                .imageHandoffNotes,
              null,
              2,
            ),
            ...(input.revisionFeedback
              ? [
                  "",
                  "ข้อเสนอแนะจากด่านตรวจสอบที่ต้องแก้ไขในรอบนี้:",
                  input.revisionFeedback,
                ]
              : []),
          ].join("\n"),
        },
      ],
    });

  const rawContent = completion.content?.trim();

  if (!rawContent) {
    throw new Error(
      "Image Creator did not return a response",
    );
  }

  const output =
    parseImageCreatorResponse(rawContent);

  // Generate the real file for every asset before this step can be
  // considered "completed" -- until now this stage only ever produced a
  // text plan/prompt (see the old "ยังไม่มีไฟล์รูปจริง" caption on
  // ImagePlanPreview), never an actual image. A failure here fails the
  // whole step (existing catch in the caller marks it 'failed', which the
  // QA/revision machinery already knows how to handle) rather than
  // silently shipping a card with a missing image nobody would notice
  // until review. Each asset also gets the one-shot vision QA + at-most-
  // one-retry pass (generateAndReviewImageAsset) instead of leaving image
  // correctness to the 3 text-only ด่าน gates downstream.
  const reviewedAssets = await Promise.all(
    output.assets.map(async (asset) => {
      const contentItem = input.contentWriterOutput.contentItems.find(
        (item) => item.sequence === asset.contentSequence,
      );

      const { imageUrl, qaReport } = await generateAndReviewImageAsset({
        tenantId: input.tenantId,
        workflowId: input.workflowId,
        requestText: input.requestText,
        contentCaption: contentItem?.caption ?? "",
        asset,
      });

      return { asset: { ...asset, imageUrl }, qaReport };
    }),
  );

  const qaEscalation = reviewedAssets
    .map((entry) => entry.qaReport)
    .find((report) => !report.passed);

  return {
    employee: {
      key: "image_creator",
      name: employee.name,
      role: employee.role,
    },
    task: {
      step: input.executionStep.step,
      title: input.executionStep.title,
      purpose: input.executionStep.purpose,
    },
    output: {
      ...output,
      assets: reviewedAssets.map((entry) => entry.asset),
    },
    qaEscalation: qaEscalation
      ? {
          reason: `พลอยตรวจภาพแล้วพบปัญหาที่แก้ไม่ผ่านหลังลองแก้ 1 ครั้ง: ${qaEscalation.summary}`,
        }
      : null,
    imageQaSummary:
      reviewedAssets.length > 0
        ? reviewedAssets
            .map(
              (entry, index) =>
                `Asset ${index + 1} (${entry.qaReport.passed ? "ผ่าน" : "ไม่ผ่าน"}): ${entry.qaReport.summary}` +
                (entry.qaReport.issues.length > 0
                  ? ` [${entry.qaReport.issues.join("; ")}]`
                  : ""),
            )
            .join("\n")
        : null,
    generation: {
      model: completion.model,
      promptTokens: completion.usage.promptTokens,
      completionTokens:
        completion.usage.completionTokens,
      totalTokens: completion.usage.totalTokens,
    },
  };
}

const REVISE_IMAGE_ASSET_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    revisedAsset: IMAGE_ASSET_JSON_SCHEMA,
  },
  required: ["revisedAsset"],
  additionalProperties: false,
} as const;

function parseReviseImageAssetResponse(
  raw: string,
  expectedSequence: number,
  expectedContentSequence: number,
): ImageAssetPlan {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Image Creator did not return valid JSON for the revision",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Image Creator revision response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  const revisedAsset = parseImageAsset(
    candidate.revisedAsset,
    "revisedAsset",
  );

  // sequence/contentSequence identify which asset this overwrites -- trust
  // the caller's target, not whatever the model echoed back, same
  // rationale as reviseContentItem's sequence handling.
  return {
    ...revisedAsset,
    sequence: expectedSequence,
    contentSequence: expectedContentSequence,
  };
}

export type ReviseImageItemInput = {
  tenantId?: number | null;
  workflowId: number;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  strategyBrief: ContentStrategistStrategyBrief;
  targetContentItem: ContentWriterItem;
  targetAsset: ImageAssetPlan;
  // Other image assets in the same batch, for brand/style consistency
  // context only -- never persisted, same rule as reviseContentItem's
  // siblingItems.
  siblingAssets: ImageAssetPlan[];
  revisionNote: string;
};

export type ReviseImageItemResult = {
  asset: ImageAssetPlan;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

/**
 * Revises exactly one Image asset in place, mirroring
 * content-writer.ts's reviseContentItem -- the Owner asked to fix one
 * card's image, not regenerate every image in the workflow, so the other
 * assets must come back untouched (callers should only persist `asset`,
 * never the siblings).
 */
export async function reviseImageItem(
  input: ReviseImageItemInput,
): Promise<ReviseImageItemResult> {
  const employee = getMarketingEmployee(
    "image_creator",
  );

  if (!employee.active) {
    throw new Error(
      "Image Creator is inactive",
    );
  }

  const model =
    process.env.IMAGE_CREATOR_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion =
    await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "image_creator",
      model,
      temperature: 0.3,
      responseFormat: {
        type: "json_schema",
        jsonSchema: {
          name: "image_creator_revision",
          strict: true,
          schema:
            REVISE_IMAGE_ASSET_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือ Image Creator ของ Marketing Department ใน KrobTeam",
            "Owner ขอให้แก้ไข Image Asset เพียง 1 ชิ้นจากชุดที่คุณเคยวางแผนไว้แล้ว",
            "",
            "กฎสำคัญ:",
            "- แก้ไขเฉพาะ Image Asset ที่ระบุเท่านั้น ห้ามเปลี่ยน sequence หรือ contentSequence",
            "- ใช้ Image Asset อื่นในชุดเดียวกันเป็น context เพื่อรักษาความสอดคล้องของสไตล์และแบรนด์ แต่ห้ามคัดลอกหรือเปลี่ยนแปลงชิ้นอื่น",
            "- ทำตามคำขอแก้ไขของ Owner ให้ตรงประเด็นที่สุด",
            "- ห้ามแต่งรายละเอียดสินค้า โลโก้ สีแบรนด์ บรรจุภัณฑ์ ราคา หรือคุณสมบัติที่ไม่มีข้อมูล -- ใส่ราคาได้ก็ต่อเมื่อมีราคาจริงระบุอยู่ใน context ที่ให้มาเท่านั้น",
            "- ถ้า Image Asset เดิมมี textOverlay (headline/sub-headline/ราคา) อยู่แล้ว ให้คงไว้เว้นแต่คำขอแก้ไขจะระบุให้เปลี่ยน และต้องอธิบายตำแหน่ง/สไตล์ข้อความนั้นใน imagePrompt ด้วยเสมอ ไม่ใช่แค่ระบุใน textOverlay เฉยๆ",
            "- Image Prompt ต้องอธิบาย visual concept, subject, environment, composition, lighting, mood และ camera direction",
            "- ห้ามระบุชื่อ AI Model หรือ Provider",
            "- ห้ามอ้างว่าได้สร้างภาพจริง เพราะขั้นนี้สร้างเฉพาะแผนและ Prompt",
            "- ตอบเป็นภาษาไทย แต่ imagePrompt และ negativePrompt สามารถเป็นภาษาอังกฤษ",
          ].join("\n"),
        },
        {
          role: "user",
          content: [
            "Original Owner Request:",
            input.requestText,
            "",
            "Manager Analysis:",
            JSON.stringify(
              input.managerAnalysis,
              null,
              2,
            ),
            "",
            "Strategy Brief:",
            JSON.stringify(
              input.strategyBrief,
              null,
              2,
            ),
            "",
            "Content Item ที่ Image นี้ประกอบอยู่ (caption/imageDirection สำหรับอ้างอิง):",
            JSON.stringify(
              input.targetContentItem,
              null,
              2,
            ),
            "",
            "Image Asset ที่ต้องแก้ไข:",
            JSON.stringify(
              input.targetAsset,
              null,
              2,
            ),
            "",
            "Image Asset อื่นในชุดเดียวกัน (context เท่านั้น ห้ามแก้ไข):",
            JSON.stringify(
              input.siblingAssets,
              null,
              2,
            ),
            "",
            "คำขอแก้ไขจาก Owner:",
            input.revisionNote,
          ].join("\n"),
        },
      ],
    });

  const rawContent = completion.content?.trim();

  if (!rawContent) {
    throw new Error(
      "Image Creator did not return a revision",
    );
  }

  const revisedAsset = parseReviseImageAssetResponse(
    rawContent,
    input.targetAsset.sequence,
    input.targetAsset.contentSequence,
  );

  const generated = await generateImageAssetFile({
    tenantId: input.tenantId,
    workflowId: input.workflowId,
    asset: revisedAsset,
  });

  const asset: ImageAssetPlan = {
    ...revisedAsset,
    imageUrl: generated.url,
  };

  return {
    asset,
    generation: {
      model: completion.model,
      promptTokens: completion.usage.promptTokens,
      completionTokens:
        completion.usage.completionTokens,
      totalTokens: completion.usage.totalTokens,
    },
  };
}
