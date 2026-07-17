import type {
  ContentStrategistStrategyBrief,
} from "@/lib/content-strategist";
import type {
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
import type {
  VideoCreatorOutput,
} from "@/lib/video-creator";

const DEFAULT_MODEL = "gpt-4.1-mini";

export type PublisherDecision =
  | "approved"
  | "revision_required"
  | "blocked";

export type PublisherInput = {
  tenantId?: number | null;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  executionStep: MarketingExecutionStep;
  strategyBrief: ContentStrategistStrategyBrief;
  contentWriterOutput: ContentWriterOutput;
  imageCreatorOutput: ImageCreatorOutput | null;
  videoCreatorOutput: VideoCreatorOutput | null;
};

export type PublisherContentReview = {
  contentSequence: number;
  title: string;
  decision: PublisherDecision;
  contentChecks: string[];
  imageChecks: string[];
  videoChecks: string[];
  revisionInstructions: string[];
};

export type PublisherOutput = {
  overallDecision: PublisherDecision;
  executiveSummary: string;
  contentReviews: PublisherContentReview[];
  approvedContentSequences: number[];
  revisionRequiredSequences: number[];
  blockingIssues: string[];
  managerNotes: string[];
  secretaryNotes: string[];
  assumptions: string[];
  missingInformation: string[];
};

export type PublisherResult = {
  employee: {
    key: "publisher";
    name: string;
    role: string;
  };
  task: {
    step: number;
    title: string;
    purpose: string;
  };
  output: PublisherOutput;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

const PUBLISHER_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    overallDecision: {
      type: "string",
      enum: [
        "approved",
        "revision_required",
        "blocked",
      ],
    },
    executiveSummary: {
      type: "string",
    },
    contentReviews: {
      type: "array",
      items: {
        type: "object",
        properties: {
          contentSequence: {
            type: "integer",
          },
          title: {
            type: "string",
          },
          decision: {
            type: "string",
            enum: [
              "approved",
              "revision_required",
              "blocked",
            ],
          },
          contentChecks: {
            type: "array",
            items: {
              type: "string",
            },
          },
          imageChecks: {
            type: "array",
            items: {
              type: "string",
            },
          },
          videoChecks: {
            type: "array",
            items: {
              type: "string",
            },
          },
          revisionInstructions: {
            type: "array",
            items: {
              type: "string",
            },
          },
        },
        required: [
          "contentSequence",
          "title",
          "decision",
          "contentChecks",
          "imageChecks",
          "videoChecks",
          "revisionInstructions",
        ],
        additionalProperties: false,
      },
    },
    approvedContentSequences: {
      type: "array",
      items: {
        type: "integer",
      },
    },
    revisionRequiredSequences: {
      type: "array",
      items: {
        type: "integer",
      },
    },
    blockingIssues: {
      type: "array",
      items: {
        type: "string",
      },
    },
    managerNotes: {
      type: "array",
      items: {
        type: "string",
      },
    },
    secretaryNotes: {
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
    "overallDecision",
    "executiveSummary",
    "contentReviews",
    "approvedContentSequences",
    "revisionRequiredSequences",
    "blockingIssues",
    "managerNotes",
    "secretaryNotes",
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
      `Publisher response field ${fieldName} was invalid`,
    );
  }

  return value.trim();
}

function parseStringArray(
  value: unknown,
  fieldName: string,
): string[] {
  if (!Array.isArray(value)) {
    throw new Error(
      `Publisher response field ${fieldName} was not an array`,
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
      `Publisher response field ${fieldName} was invalid`,
    );
  }

  return value;
}

function parseIntegerArray(
  value: unknown,
  fieldName: string,
): number[] {
  if (!Array.isArray(value)) {
    throw new Error(
      `Publisher response field ${fieldName} was not an array`,
    );
  }

  return value.map((item, index) =>
    parsePositiveInteger(
      item,
      `${fieldName}[${index}]`,
    ),
  );
}

function parseDecision(
  value: unknown,
  fieldName: string,
): PublisherDecision {
  if (
    value !== "approved" &&
    value !== "revision_required" &&
    value !== "blocked"
  ) {
    throw new Error(
      `Publisher response field ${fieldName} was invalid`,
    );
  }

  return value;
}

function parsePublisherResponse(
  raw: string,
): PublisherOutput {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Publisher did not return valid JSON",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Publisher response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  if (!Array.isArray(candidate.contentReviews)) {
    throw new Error(
      "Publisher response field contentReviews was not an array",
    );
  }

  const contentReviews =
    candidate.contentReviews.map(
      (
        rawReview,
        index,
      ): PublisherContentReview => {
        if (
          typeof rawReview !== "object" ||
          rawReview === null
        ) {
          throw new Error(
            `Publisher contentReviews[${index}] was invalid`,
          );
        }

        const review =
          rawReview as Record<string, unknown>;

        return {
          contentSequence: parsePositiveInteger(
            review.contentSequence,
            `contentReviews[${index}].contentSequence`,
          ),
          title: parseString(
            review.title,
            `contentReviews[${index}].title`,
          ),
          decision: parseDecision(
            review.decision,
            `contentReviews[${index}].decision`,
          ),
          contentChecks: parseStringArray(
            review.contentChecks,
            `contentReviews[${index}].contentChecks`,
          ),
          imageChecks: parseStringArray(
            review.imageChecks,
            `contentReviews[${index}].imageChecks`,
          ),
          videoChecks: parseStringArray(
            review.videoChecks,
            `contentReviews[${index}].videoChecks`,
          ),
          revisionInstructions:
            parseStringArray(
              review.revisionInstructions,
              `contentReviews[${index}].revisionInstructions`,
            ),
        };
      },
    );

  if (contentReviews.length === 0) {
    throw new Error(
      "Publisher returned no content reviews",
    );
  }

  return {
    overallDecision: parseDecision(
      candidate.overallDecision,
      "overallDecision",
    ),
    executiveSummary: parseString(
      candidate.executiveSummary,
      "executiveSummary",
    ),
    contentReviews,
    approvedContentSequences:
      parseIntegerArray(
        candidate.approvedContentSequences,
        "approvedContentSequences",
      ),
    revisionRequiredSequences:
      parseIntegerArray(
        candidate.revisionRequiredSequences,
        "revisionRequiredSequences",
      ),
    blockingIssues: parseStringArray(
      candidate.blockingIssues,
      "blockingIssues",
    ),
    managerNotes: parseStringArray(
      candidate.managerNotes,
      "managerNotes",
    ),
    secretaryNotes: parseStringArray(
      candidate.secretaryNotes,
      "secretaryNotes",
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

export async function runPublisher(
  input: PublisherInput,
): Promise<PublisherResult> {
  if (
    input.executionStep.assignedEmployeeKey !==
    "publisher"
  ) {
    throw new Error(
      "Execution step is not assigned to Publisher",
    );
  }

  const employee =
    getMarketingEmployee("publisher");

  if (!employee.active) {
    throw new Error("Publisher is inactive");
  }

  const model =
    process.env.PUBLISHER_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion =
    await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "publisher",
      model,
      temperature: 0.1,
      responseFormat: {
        type: "json_schema",
        jsonSchema: {
          name: "publisher_output",
          strict: true,
          schema:
            PUBLISHER_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือ Publisher ของ Marketing Department ใน Goblin AI",
            "คุณเป็น Quality Gate ก่อนส่งงานกลับ Khaohom และ Secretary Mali",
            "",
            "หน้าที่:",
            "- ตรวจว่าเนื้อหาตรงกับ Strategy Brief",
            "- ตรวจ Hook, Caption, CTA และ Brand Voice",
            "- ตรวจว่างานภาพและวิดีโอสัมพันธ์กับเนื้อหา",
            "- ตรวจความครบถ้วนก่อนเผยแพร่",
            "- อนุมัติ ส่งกลับแก้ไข หรือ Block งาน",
            "",
            "กฎ:",
            "- ตรวจทุก Content Item จาก Content Writer",
            "- หาก Content Item ต้องใช้ภาพ ต้องมี Image Asset ที่ contentSequence ตรงกัน",
            "- หาก Content Item ต้องใช้วิดีโอ ต้องมี Video Asset ที่ contentSequence ตรงกัน",
            "- หากข้อมูลสินค้า ราคา โปรโมชั่น หรือข้อเท็จจริงสำคัญยังขาด ให้พิจารณา revision_required หรือ blocked",
            "- approved ใช้เมื่อชิ้นงานพร้อมส่งต่อจริง",
            "- revision_required ใช้เมื่อแก้ไขได้โดยทีม Marketing",
            "- blocked ใช้เมื่อขาดข้อมูลจาก Owner หรือข้อมูลบริษัทที่ทีมสร้างเองไม่ได้",
            "- ห้ามสร้างเนื้อหาใหม่แทน Content Writer",
            "- ห้ามสร้าง Prompt ใหม่แทน Image Creator หรือ Video Creator",
            "- ห้ามเปิดเผย AI Model หรือ Provider",
            "- ตอบเป็นภาษาไทย",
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
            "Content Writer Output:",
            JSON.stringify(
              input.contentWriterOutput,
              null,
              2,
            ),
            "",
            "Image Creator Output:",
            JSON.stringify(
              input.imageCreatorOutput,
              null,
              2,
            ),
            "",
            "Video Creator Output:",
            JSON.stringify(
              input.videoCreatorOutput,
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
      "Publisher did not return a response",
    );
  }

  const output =
    parsePublisherResponse(rawContent);

  return {
    employee: {
      key: "publisher",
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
