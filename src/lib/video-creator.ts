import type {
  ContentStrategistStrategyBrief,
} from "@/lib/content-strategist";
import type {
  ContentWriterItem,
  ContentWriterOutput,
} from "@/lib/content-writer";
import { getMarketingEmployee } from "@/lib/employee-registry";
import type {
  ImageCreatorOutput,
} from "@/lib/image-creator";
import type {
  MarketingExecutionStep,
  MarketingManagerAnalysis,
} from "@/lib/marketing-manager";
import { routeChatCompletion } from "@/lib/provider-router";

const DEFAULT_MODEL = "gpt-4.1-mini";

export type VideoCreatorInput = {
  tenantId?: number | null;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  executionStep: MarketingExecutionStep;
  strategyBrief: ContentStrategistStrategyBrief;
  contentWriterOutput: ContentWriterOutput;
  // Image Creator's plan for the same Content Items, when one already
  // exists in this workflow (null if Image Creator hasn't run yet, or this
  // workflow has no image step at all) -- lets Video Creator keep visual
  // tone/mood/composition consistent with the still-image plan instead of
  // inventing its own visual direction independently. Only the assets
  // whose contentSequence matches a Content Item this call is actually
  // producing video for are ever included (see runVideoCreator), so this
  // never leaks unrelated image assets into the prompt.
  imageCreatorOutput: ImageCreatorOutput | null;
  // Set only when the QA pipeline (เหนือ/พลอย/มะลิ) bounced this step back
  // for a redo -- appended to the prompt so the regenerated output actually
  // addresses what the gate flagged.
  revisionFeedback?: string;
};

export type VideoShot = {
  shot: number;
  durationSeconds: number;
  visual: string;
  action: string;
  cameraDirection: string;
  motionDirection: string;
  narration: string | null;
  onScreenText: string | null;
};

export type VideoAssetPlan = {
  sequence: number;
  contentSequence: number;
  title: string;
  objective: string;
  format: string;
  durationSeconds: number;
  aspectRatio: string;
  videoConcept: string;
  openingHook: string;
  storyboard: VideoShot[];
  audioDirection: string;
  editingDirection: string;
  callToAction: string;
  videoPrompt: string;
  negativePrompt: string;
  qualityChecklist: string[];
  // The real generated file's /media/... URL, null until a real video-
  // generation step exists (see AGENTS.md KrobStudio Phase 0/1 plan) --
  // mirrors ImageAssetPlan.imageUrl in image-creator.ts. parseVideoAsset
  // never reads this back off a raw LLM response, it's always null there;
  // a future generation step will populate it after the fact the same way
  // runImageCreator/reviseImageItem do for images.
  videoUrl: string | null;
};

export type VideoCreatorOutput = {
  creativeDirection: string;
  assets: VideoAssetPlan[];
  publisherReviewNotes: string[];
  assumptions: string[];
  missingInformation: string[];
};

export type VideoCreatorResult = {
  employee: {
    key: "video_creator";
    name: string;
    role: string;
  };
  task: {
    step: number;
    title: string;
    purpose: string;
  };
  output: VideoCreatorOutput;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

const VIDEO_ASSET_JSON_SCHEMA = {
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
    format: {
      type: "string",
    },
    durationSeconds: {
      type: "integer",
    },
    aspectRatio: {
      type: "string",
    },
    videoConcept: {
      type: "string",
    },
    openingHook: {
      type: "string",
    },
    storyboard: {
      type: "array",
      items: {
        type: "object",
        properties: {
          shot: {
            type: "integer",
          },
          durationSeconds: {
            type: "integer",
          },
          visual: {
            type: "string",
          },
          action: {
            type: "string",
          },
          cameraDirection: {
            type: "string",
          },
          motionDirection: {
            type: "string",
          },
          narration: {
            type: ["string", "null"],
          },
          onScreenText: {
            type: ["string", "null"],
          },
        },
        required: [
          "shot",
          "durationSeconds",
          "visual",
          "action",
          "cameraDirection",
          "motionDirection",
          "narration",
          "onScreenText",
        ],
        additionalProperties: false,
      },
    },
    audioDirection: {
      type: "string",
    },
    editingDirection: {
      type: "string",
    },
    callToAction: {
      type: "string",
    },
    videoPrompt: {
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
    "format",
    "durationSeconds",
    "aspectRatio",
    "videoConcept",
    "openingHook",
    "storyboard",
    "audioDirection",
    "editingDirection",
    "callToAction",
    "videoPrompt",
    "negativePrompt",
    "qualityChecklist",
  ],
  additionalProperties: false,
} as const;

const VIDEO_CREATOR_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    creativeDirection: {
      type: "string",
    },
    assets: {
      type: "array",
      items: VIDEO_ASSET_JSON_SCHEMA,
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
      `Video Creator response field ${fieldName} was invalid`,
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
      `Video Creator response field ${fieldName} was not an array`,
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
      `Video Creator response field ${fieldName} was invalid`,
    );
  }

  return value;
}

function parseVideoAsset(
  rawAsset: unknown,
  fieldPrefix: string,
): VideoAssetPlan {
  if (
    typeof rawAsset !== "object" ||
    rawAsset === null
  ) {
    throw new Error(
      `Video Creator ${fieldPrefix} was invalid`,
    );
  }

  const asset =
    rawAsset as Record<string, unknown>;

  if (!Array.isArray(asset.storyboard)) {
    throw new Error(
      `Video Creator ${fieldPrefix}.storyboard was not an array`,
    );
  }

  const storyboard = asset.storyboard.map(
    (rawShot, shotIndex): VideoShot => {
      if (
        typeof rawShot !== "object" ||
        rawShot === null
      ) {
        throw new Error(
          `Video Creator ${fieldPrefix}.storyboard[${shotIndex}] was invalid`,
        );
      }

      const shot =
        rawShot as Record<string, unknown>;

      return {
        shot: parsePositiveInteger(
          shot.shot,
          `${fieldPrefix}.storyboard[${shotIndex}].shot`,
        ),
        durationSeconds: parsePositiveInteger(
          shot.durationSeconds,
          `${fieldPrefix}.storyboard[${shotIndex}].durationSeconds`,
        ),
        visual: parseString(
          shot.visual,
          `${fieldPrefix}.storyboard[${shotIndex}].visual`,
        ),
        action: parseString(
          shot.action,
          `${fieldPrefix}.storyboard[${shotIndex}].action`,
        ),
        cameraDirection: parseString(
          shot.cameraDirection,
          `${fieldPrefix}.storyboard[${shotIndex}].cameraDirection`,
        ),
        motionDirection: parseString(
          shot.motionDirection,
          `${fieldPrefix}.storyboard[${shotIndex}].motionDirection`,
        ),
        narration: parseNullableString(
          shot.narration,
          `${fieldPrefix}.storyboard[${shotIndex}].narration`,
        ),
        onScreenText: parseNullableString(
          shot.onScreenText,
          `${fieldPrefix}.storyboard[${shotIndex}].onScreenText`,
        ),
      };
    },
  );

  if (storyboard.length === 0) {
    throw new Error(
      `Video Creator ${fieldPrefix} returned an empty storyboard`,
    );
  }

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
    format: parseString(
      asset.format,
      `${fieldPrefix}.format`,
    ),
    durationSeconds: parsePositiveInteger(
      asset.durationSeconds,
      `${fieldPrefix}.durationSeconds`,
    ),
    aspectRatio: parseString(
      asset.aspectRatio,
      `${fieldPrefix}.aspectRatio`,
    ),
    videoConcept: parseString(
      asset.videoConcept,
      `${fieldPrefix}.videoConcept`,
    ),
    openingHook: parseString(
      asset.openingHook,
      `${fieldPrefix}.openingHook`,
    ),
    storyboard,
    audioDirection: parseString(
      asset.audioDirection,
      `${fieldPrefix}.audioDirection`,
    ),
    editingDirection: parseString(
      asset.editingDirection,
      `${fieldPrefix}.editingDirection`,
    ),
    callToAction: parseString(
      asset.callToAction,
      `${fieldPrefix}.callToAction`,
    ),
    videoPrompt: parseString(
      asset.videoPrompt,
      `${fieldPrefix}.videoPrompt`,
    ),
    negativePrompt: parseString(
      asset.negativePrompt,
      `${fieldPrefix}.negativePrompt`,
    ),
    qualityChecklist: parseStringArray(
      asset.qualityChecklist,
      `${fieldPrefix}.qualityChecklist`,
    ),
    videoUrl: null,
  };
}

function parseVideoCreatorResponse(
  raw: string,
): VideoCreatorOutput {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Video Creator did not return valid JSON",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Video Creator response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  if (!Array.isArray(candidate.assets)) {
    throw new Error(
      "Video Creator response field assets was not an array",
    );
  }

  const assets = candidate.assets.map(
    (rawAsset, index): VideoAssetPlan =>
      parseVideoAsset(rawAsset, `assets[${index}]`),
  );

  if (assets.length === 0) {
    throw new Error(
      "Video Creator returned no video assets",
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

export async function runVideoCreator(
  input: VideoCreatorInput,
): Promise<VideoCreatorResult> {
  if (
    input.executionStep.assignedEmployeeKey !==
    "video_creator"
  ) {
    throw new Error(
      "Execution step is not assigned to Video Creator",
    );
  }

  const employee =
    getMarketingEmployee("video_creator");

  if (!employee.active) {
    throw new Error(
      "Video Creator is inactive",
    );
  }

  const videoContentItems =
    input.contentWriterOutput.contentItems.filter(
      (item) =>
        item.videoDirection !== null ||
        item.format
          .toLowerCase()
          .includes("video") ||
        item.format.includes("วิดีโอ"),
    );

  if (videoContentItems.length === 0) {
    throw new Error(
      "No video content items were provided to Video Creator",
    );
  }

  // Only the Image Creator assets planned for the same Content Items this
  // call is producing video for -- an unrelated image asset from another
  // Content Item in the same Workflow would just be noise (or worse,
  // wrongly pull the video's visual direction toward a different piece of
  // content).
  const videoContentSequences = new Set(
    videoContentItems.map((item) => item.sequence),
  );

  const relatedImageAssets = (
    input.imageCreatorOutput?.assets ?? []
  ).filter((asset) =>
    videoContentSequences.has(asset.contentSequence),
  );

  const model =
    process.env.VIDEO_CREATOR_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion =
    await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "video_creator",
      model,
      temperature: 0.3,
      responseFormat: {
        type: "json_schema",
        jsonSchema: {
          name: "video_creator_output",
          strict: true,
          schema:
            VIDEO_CREATOR_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือ Video Creator ของ Marketing Department ใน KrobTeam",
            "คุณรับ Strategy Brief จาก Content Strategist และ Content Package จาก Content Writer",
            "หน้าที่ของคุณคือสร้าง Video Concept, Storyboard, Shot List, Motion Plan, Camera Direction และ Video Prompt",
            "",
            "กฎสำคัญ:",
            "- สร้าง asset เฉพาะ Content Item ที่ต้องใช้วิดีโอ",
            "- ห้ามแต่งรายละเอียดสินค้า ราคา โลโก้ สีแบรนด์ คุณสมบัติ หรือผลลัพธ์ที่ไม่มีข้อมูล",
            "- หากข้อมูลไม่พอ ให้ใช้แนวทางกลางและบันทึกใน missingInformation",
            "- Storyboard ต้องแบ่งเป็น shot ที่นำไปผลิตต่อได้จริง",
            "- ผลรวม durationSeconds ของแต่ละ shot ควรใกล้เคียง durationSeconds ของ asset",
            "- Opening Hook ต้องดึงความสนใจภายใน 3-5 วินาทีแรก",
            "- Aspect Ratio ต้องเหมาะกับ Facebook",
            "- Video Prompt ต้องอธิบาย subject, scene, action, camera, motion, lighting, mood และ pacing",
            "- Negative Prompt ต้องลดปัญหาภาพสั่น รูปร่างผิด หน้าเพี้ยน ตัวหนังสือผิด โลโก้ปลอม และ motion ผิดธรรมชาติ",
            "- ถ้ามี Image Plan ให้ Content Item เดียวกัน ให้แนวคิดภาพ โทนสี บรรยากาศ และองค์ประกอบของวิดีโอสอดคล้องไปในทางเดียวกับ Image Plan นั้น ไม่ขัดแย้งกัน (ไม่ต้องเหมือนกันทุกช็อต แต่ผู้ชมต้องรู้สึกว่าเป็นแคมเปญเดียวกัน)",
            "- ห้ามระบุชื่อ AI Model หรือ Provider",
            "- ห้ามอ้างว่าได้สร้างวิดีโอจริง เพราะขั้นนี้สร้างเฉพาะแผนและ Prompt",
            "- ตอบเป็นภาษาไทย แต่ videoPrompt และ negativePrompt สามารถเป็นภาษาอังกฤษ",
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
            "Video Content Items:",
            JSON.stringify(
              videoContentItems,
              null,
              2,
            ),
            "",
            "Video Handoff Notes:",
            JSON.stringify(
              input.contentWriterOutput
                .videoHandoffNotes,
              null,
              2,
            ),
            ...(relatedImageAssets.length > 0
              ? [
                  "",
                  "Image Plan สำหรับ Content Item เดียวกัน (ทำแนวภาพของวิดีโอให้สอดคล้องกัน):",
                  JSON.stringify(
                    relatedImageAssets,
                    null,
                    2,
                  ),
                ]
              : []),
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
      "Video Creator did not return a response",
    );
  }

  const output =
    parseVideoCreatorResponse(rawContent);

  return {
    employee: {
      key: "video_creator",
      name: employee.name,
      role: employee.role,
    },
    task: {
      step: input.executionStep.step,
      title: input.executionStep.title,
      purpose: input.executionStep.purpose,
    },
    output,
    generation: {
      model: completion.model,
      promptTokens: completion.usage.promptTokens,
      completionTokens:
        completion.usage.completionTokens,
      totalTokens: completion.usage.totalTokens,
    },
  };
}

const REVISE_VIDEO_ASSET_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    revisedAsset: VIDEO_ASSET_JSON_SCHEMA,
  },
  required: ["revisedAsset"],
  additionalProperties: false,
} as const;

function parseReviseVideoAssetResponse(
  raw: string,
  expectedSequence: number,
  expectedContentSequence: number,
): VideoAssetPlan {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Video Creator did not return valid JSON for the revision",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Video Creator revision response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  const revisedAsset = parseVideoAsset(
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

export type ReviseVideoItemInput = {
  tenantId?: number | null;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  strategyBrief: ContentStrategistStrategyBrief;
  targetContentItem: ContentWriterItem;
  targetAsset: VideoAssetPlan;
  // Other video assets in the same batch, for consistency context only --
  // never persisted, same rule as reviseContentItem's siblingItems.
  siblingAssets: VideoAssetPlan[];
  revisionNote: string;
};

export type ReviseVideoItemResult = {
  asset: VideoAssetPlan;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

/**
 * Revises exactly one Video asset in place, mirroring
 * content-writer.ts's reviseContentItem -- the Owner asked to fix one
 * card's video, not regenerate every video in the workflow, so the other
 * assets must come back untouched (callers should only persist `asset`,
 * never the siblings).
 */
export async function reviseVideoItem(
  input: ReviseVideoItemInput,
): Promise<ReviseVideoItemResult> {
  const employee = getMarketingEmployee(
    "video_creator",
  );

  if (!employee.active) {
    throw new Error(
      "Video Creator is inactive",
    );
  }

  const model =
    process.env.VIDEO_CREATOR_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion =
    await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "video_creator",
      model,
      temperature: 0.3,
      responseFormat: {
        type: "json_schema",
        jsonSchema: {
          name: "video_creator_revision",
          strict: true,
          schema:
            REVISE_VIDEO_ASSET_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือ Video Creator ของ Marketing Department ใน KrobTeam",
            "Owner ขอให้แก้ไข Video Asset เพียง 1 ชิ้นจากชุดที่คุณเคยวางแผนไว้แล้ว",
            "",
            "กฎสำคัญ:",
            "- แก้ไขเฉพาะ Video Asset ที่ระบุเท่านั้น ห้ามเปลี่ยน sequence หรือ contentSequence",
            "- ใช้ Video Asset อื่นในชุดเดียวกันเป็น context เพื่อรักษาความสอดคล้องของสไตล์และแบรนด์ แต่ห้ามคัดลอกหรือเปลี่ยนแปลงชิ้นอื่น",
            "- ทำตามคำขอแก้ไขของ Owner ให้ตรงประเด็นที่สุด",
            "- ห้ามแต่งรายละเอียดสินค้า ราคา โลโก้ สีแบรนด์ คุณสมบัติ หรือผลลัพธ์ที่ไม่มีข้อมูล",
            "- Storyboard ต้องแบ่งเป็น shot ที่นำไปผลิตต่อได้จริง",
            "- ผลรวม durationSeconds ของแต่ละ shot ควรใกล้เคียง durationSeconds ของ asset",
            "- ห้ามระบุชื่อ AI Model หรือ Provider",
            "- ห้ามอ้างว่าได้สร้างวิดีโอจริง เพราะขั้นนี้สร้างเฉพาะแผนและ Prompt",
            "- ตอบเป็นภาษาไทย แต่ videoPrompt และ negativePrompt สามารถเป็นภาษาอังกฤษ",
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
            "Content Item ที่ Video นี้ประกอบอยู่ (caption/videoDirection สำหรับอ้างอิง):",
            JSON.stringify(
              input.targetContentItem,
              null,
              2,
            ),
            "",
            "Video Asset ที่ต้องแก้ไข:",
            JSON.stringify(
              input.targetAsset,
              null,
              2,
            ),
            "",
            "Video Asset อื่นในชุดเดียวกัน (context เท่านั้น ห้ามแก้ไข):",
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
      "Video Creator did not return a revision",
    );
  }

  const asset = parseReviseVideoAssetResponse(
    rawContent,
    input.targetAsset.sequence,
    input.targetAsset.contentSequence,
  );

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
