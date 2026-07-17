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

export type ImageCreatorInput = {
  tenantId?: number | null;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  executionStep: MarketingExecutionStep;
  strategyBrief: ContentStrategistStrategyBrief;
  contentWriterOutput: ContentWriterOutput;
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
};

const IMAGE_CREATOR_RESPONSE_SCHEMA = {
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
    (rawAsset, index): ImageAssetPlan => {
      if (
        typeof rawAsset !== "object" ||
        rawAsset === null
      ) {
        throw new Error(
          `Image Creator assets[${index}] was invalid`,
        );
      }

      const asset =
        rawAsset as Record<string, unknown>;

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
        visualConcept: parseString(
          asset.visualConcept,
          `assets[${index}].visualConcept`,
        ),
        composition: parseString(
          asset.composition,
          `assets[${index}].composition`,
        ),
        subject: parseString(
          asset.subject,
          `assets[${index}].subject`,
        ),
        environment: parseString(
          asset.environment,
          `assets[${index}].environment`,
        ),
        cameraDirection: parseString(
          asset.cameraDirection,
          `assets[${index}].cameraDirection`,
        ),
        lighting: parseString(
          asset.lighting,
          `assets[${index}].lighting`,
        ),
        mood: parseString(
          asset.mood,
          `assets[${index}].mood`,
        ),
        brandDirection: parseString(
          asset.brandDirection,
          `assets[${index}].brandDirection`,
        ),
        textOverlay: parseNullableString(
          asset.textOverlay,
          `assets[${index}].textOverlay`,
        ),
        aspectRatio: parseString(
          asset.aspectRatio,
          `assets[${index}].aspectRatio`,
        ),
        imagePrompt: parseString(
          asset.imagePrompt,
          `assets[${index}].imagePrompt`,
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
            "คุณคือ Image Creator ของ Marketing Department ใน Goblin AI",
            "คุณรับ Strategy Brief จาก Content Strategist และ Content Package จาก Content Writer",
            "หน้าที่ของคุณคือสร้าง Image Brief และ Image Prompt สำหรับแต่ละชิ้นงานที่ต้องใช้ภาพ",
            "",
            "กฎสำคัญ:",
            "- สร้าง asset เฉพาะ Content Item ที่ต้องใช้ภาพ",
            "- ห้ามแต่งรายละเอียดสินค้า โลโก้ สีแบรนด์ บรรจุภัณฑ์ หรือคุณสมบัติที่ไม่มีข้อมูล",
            "- หากไม่มีข้อมูลแบรนด์ ให้ใช้แนวทางกลางและบันทึกใน missingInformation",
            "- Image Prompt ต้องอธิบาย visual concept, subject, environment, composition, lighting, mood และ camera direction",
            "- ห้ามระบุชื่อ AI Model หรือ Provider",
            "- ห้ามอ้างว่าได้สร้างภาพจริง เพราะขั้นนี้สร้างเฉพาะแผนและ Prompt",
            "- textOverlay ต้องสั้นและสัมพันธ์กับ Hook หรือ CTA หากไม่จำเป็นให้เป็น null",
            "- aspectRatio ต้องเหมาะกับ Facebook",
            "- negativePrompt ต้องช่วยลดข้อความผิด รูปร่างผิด โลโก้ปลอม ภาพเบลอ และองค์ประกอบผิดธรรมชาติ",
            "- ตอบเป็นภาษาไทย แต่ imagePrompt และ negativePrompt สามารถเป็นภาษาอังกฤษเพื่อพร้อมส่งให้ Capability Layer",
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
