import type {
  ContentStrategistStrategyBrief,
} from "@/lib/content-strategist";
import type {
  ContentWriterOutput,
} from "@/lib/content-writer";
import { getMarketingEmployee } from "@/lib/employee-registry";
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

const VIDEO_CREATOR_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    creativeDirection: {
      type: "string",
    },
    assets: {
      type: "array",
      items: {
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
      },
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
    (rawAsset, index): VideoAssetPlan => {
      if (
        typeof rawAsset !== "object" ||
        rawAsset === null
      ) {
        throw new Error(
          `Video Creator assets[${index}] was invalid`,
        );
      }

      const asset =
        rawAsset as Record<string, unknown>;

      if (!Array.isArray(asset.storyboard)) {
        throw new Error(
          `Video Creator assets[${index}].storyboard was not an array`,
        );
      }

      const storyboard = asset.storyboard.map(
        (rawShot, shotIndex): VideoShot => {
          if (
            typeof rawShot !== "object" ||
            rawShot === null
          ) {
            throw new Error(
              `Video Creator assets[${index}].storyboard[${shotIndex}] was invalid`,
            );
          }

          const shot =
            rawShot as Record<string, unknown>;

          return {
            shot: parsePositiveInteger(
              shot.shot,
              `assets[${index}].storyboard[${shotIndex}].shot`,
            ),
            durationSeconds: parsePositiveInteger(
              shot.durationSeconds,
              `assets[${index}].storyboard[${shotIndex}].durationSeconds`,
            ),
            visual: parseString(
              shot.visual,
              `assets[${index}].storyboard[${shotIndex}].visual`,
            ),
            action: parseString(
              shot.action,
              `assets[${index}].storyboard[${shotIndex}].action`,
            ),
            cameraDirection: parseString(
              shot.cameraDirection,
              `assets[${index}].storyboard[${shotIndex}].cameraDirection`,
            ),
            motionDirection: parseString(
              shot.motionDirection,
              `assets[${index}].storyboard[${shotIndex}].motionDirection`,
            ),
            narration: parseNullableString(
              shot.narration,
              `assets[${index}].storyboard[${shotIndex}].narration`,
            ),
            onScreenText: parseNullableString(
              shot.onScreenText,
              `assets[${index}].storyboard[${shotIndex}].onScreenText`,
            ),
          };
        },
      );

      if (storyboard.length === 0) {
        throw new Error(
          `Video Creator assets[${index}] returned an empty storyboard`,
        );
      }

      return {
        sequence: parsePositiveInteger(
          asset.sequence,
          `assets[${index}].sequence`,
        ),
        contentSequence: parsePositiveInteger(
          asset.contentSequence,
          `assets[${index}].contentSequence`,
        ),
        title: parseString(
          asset.title,
          `assets[${index}].title`,
        ),
        objective: parseString(
          asset.objective,
          `assets[${index}].objective`,
        ),
        format: parseString(
          asset.format,
          `assets[${index}].format`,
        ),
        durationSeconds: parsePositiveInteger(
          asset.durationSeconds,
          `assets[${index}].durationSeconds`,
        ),
        aspectRatio: parseString(
          asset.aspectRatio,
          `assets[${index}].aspectRatio`,
        ),
        videoConcept: parseString(
          asset.videoConcept,
          `assets[${index}].videoConcept`,
        ),
        openingHook: parseString(
          asset.openingHook,
          `assets[${index}].openingHook`,
        ),
        storyboard,
        audioDirection: parseString(
          asset.audioDirection,
          `assets[${index}].audioDirection`,
        ),
        editingDirection: parseString(
          asset.editingDirection,
          `assets[${index}].editingDirection`,
        ),
        callToAction: parseString(
          asset.callToAction,
          `assets[${index}].callToAction`,
        ),
        videoPrompt: parseString(
          asset.videoPrompt,
          `assets[${index}].videoPrompt`,
        ),
        negativePrompt: parseString(
          asset.negativePrompt,
          `assets[${index}].negativePrompt`,
        ),
        qualityChecklist: parseStringArray(
          asset.qualityChecklist,
          `assets[${index}].qualityChecklist`,
        ),
      };
    },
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
            "คุณคือ Video Creator ของ Marketing Department ใน Goblin AI",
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
