import type {
  ContentStrategistStrategyBrief,
} from "@/lib/content-strategist";
import { getMarketingEmployee } from "@/lib/employee-registry";
import type {
  MarketingExecutionStep,
  MarketingManagerAnalysis,
} from "@/lib/marketing-manager";
import { routeChatCompletion } from "@/lib/provider-router";
import {
  semanticSearch,
  type SemanticSearchResult,
} from "@/lib/semantic-search";

const DEFAULT_MODEL = "gpt-4.1-mini";
const DEFAULT_TOP_K = 10;
const MAX_CONTEXT_CHARACTERS = 30000;

export type ContentWriterInput = {
  tenantId: number;
  knowledgeBaseId: number;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  executionStep: MarketingExecutionStep;
  strategyBrief: ContentStrategistStrategyBrief;
};

export type ContentWriterItem = {
  sequence: number;
  title: string;
  funnelStage: string;
  contentPillar: string;
  format: string;
  hook: string;
  caption: string;
  callToAction: string;
  imageDirection: string | null;
  videoDirection: string | null;
};

export type ContentWriterOutput = {
  writingDirection: string;
  brandVoiceApproach: string;
  contentItems: ContentWriterItem[];
  imageHandoffNotes: string[];
  videoHandoffNotes: string[];
  publisherReviewNotes: string[];
  assumptions: string[];
  missingInformation: string[];
};

export type ContentWriterCitation = {
  rank: number;
  documentId: number;
  documentTitle: string;
  chunkId: number;
  chunkIndex: number;
  chunkText: string;
  hybridScore: number;
};

export type ContentWriterResult = {
  employee: {
    key: "content_writer";
    name: string;
    role: string;
  };
  task: {
    step: number;
    title: string;
    purpose: string;
  };
  output: ContentWriterOutput;
  knowledge: {
    resultCount: number;
    citations: ContentWriterCitation[];
  };
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

const CONTENT_WRITER_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    writingDirection: {
      type: "string",
    },
    brandVoiceApproach: {
      type: "string",
    },
    contentItems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          sequence: {
            type: "integer",
          },
          title: {
            type: "string",
          },
          funnelStage: {
            type: "string",
          },
          contentPillar: {
            type: "string",
          },
          format: {
            type: "string",
          },
          hook: {
            type: "string",
          },
          caption: {
            type: "string",
          },
          callToAction: {
            type: "string",
          },
          imageDirection: {
            type: ["string", "null"],
          },
          videoDirection: {
            type: ["string", "null"],
          },
        },
        required: [
          "sequence",
          "title",
          "funnelStage",
          "contentPillar",
          "format",
          "hook",
          "caption",
          "callToAction",
          "imageDirection",
          "videoDirection",
        ],
        additionalProperties: false,
      },
    },
    imageHandoffNotes: {
      type: "array",
      items: {
        type: "string",
      },
    },
    videoHandoffNotes: {
      type: "array",
      items: {
        type: "string",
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
    "writingDirection",
    "brandVoiceApproach",
    "contentItems",
    "imageHandoffNotes",
    "videoHandoffNotes",
    "publisherReviewNotes",
    "assumptions",
    "missingInformation",
  ],
  additionalProperties: false,
} as const;

function buildKnowledgeContext(
  results: SemanticSearchResult[],
): string {
  const blocks: string[] = [];
  let totalCharacters = 0;

  for (const result of results) {
    const block = [
      `[${result.rank}]`,
      `Document: ${result.documentTitle}`,
      `Chunk ID: ${result.chunkId}`,
      `Chunk Index: ${result.chunkIndex}`,
      "Content:",
      result.chunkText,
    ].join("\n");

    if (
      totalCharacters + block.length >
      MAX_CONTEXT_CHARACTERS
    ) {
      break;
    }

    blocks.push(block);
    totalCharacters += block.length;
  }

  return blocks.join("\n\n---\n\n");
}

function createCitations(
  results: SemanticSearchResult[],
): ContentWriterCitation[] {
  return results.map((result) => ({
    rank: result.rank,
    documentId: result.documentId,
    documentTitle: result.documentTitle,
    chunkId: result.chunkId,
    chunkIndex: result.chunkIndex,
    chunkText: result.chunkText,
    hybridScore: result.hybridScore,
  }));
}

function parseString(
  value: unknown,
  fieldName: string,
): string {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error(
      `Content Writer response field ${fieldName} was invalid`,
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
      `Content Writer response field ${fieldName} was not an array`,
    );
  }

  return value.map((item, index) =>
    parseString(
      item,
      `${fieldName}[${index}]`,
    ),
  );
}

function parseContentWriterResponse(
  raw: string,
): ContentWriterOutput {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Content Writer did not return valid JSON",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Content Writer response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  if (!Array.isArray(candidate.contentItems)) {
    throw new Error(
      "Content Writer response field contentItems was not an array",
    );
  }

  const contentItems =
    candidate.contentItems.map(
      (rawItem, index): ContentWriterItem => {
        if (
          typeof rawItem !== "object" ||
          rawItem === null
        ) {
          throw new Error(
            `Content Writer contentItems[${index}] was invalid`,
          );
        }

        const item =
          rawItem as Record<string, unknown>;

        const sequence =
          typeof item.sequence === "number" &&
          Number.isSafeInteger(item.sequence) &&
          item.sequence > 0
            ? item.sequence
            : null;

        if (sequence === null) {
          throw new Error(
            `Content Writer contentItems[${index}].sequence was invalid`,
          );
        }

        return {
          sequence,
          title: parseString(
            item.title,
            `contentItems[${index}].title`,
          ),
          funnelStage: parseString(
            item.funnelStage,
            `contentItems[${index}].funnelStage`,
          ),
          contentPillar: parseString(
            item.contentPillar,
            `contentItems[${index}].contentPillar`,
          ),
          format: parseString(
            item.format,
            `contentItems[${index}].format`,
          ),
          hook: parseString(
            item.hook,
            `contentItems[${index}].hook`,
          ),
          caption: parseString(
            item.caption,
            `contentItems[${index}].caption`,
          ),
          callToAction: parseString(
            item.callToAction,
            `contentItems[${index}].callToAction`,
          ),
          imageDirection: parseNullableString(
            item.imageDirection,
            `contentItems[${index}].imageDirection`,
          ),
          videoDirection: parseNullableString(
            item.videoDirection,
            `contentItems[${index}].videoDirection`,
          ),
        };
      },
    );

  if (contentItems.length === 0) {
    throw new Error(
      "Content Writer returned no content items",
    );
  }

  return {
    writingDirection: parseString(
      candidate.writingDirection,
      "writingDirection",
    ),
    brandVoiceApproach: parseString(
      candidate.brandVoiceApproach,
      "brandVoiceApproach",
    ),
    contentItems,
    imageHandoffNotes: parseStringArray(
      candidate.imageHandoffNotes,
      "imageHandoffNotes",
    ),
    videoHandoffNotes: parseStringArray(
      candidate.videoHandoffNotes,
      "videoHandoffNotes",
    ),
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

export async function runContentWriter(
  input: ContentWriterInput,
): Promise<ContentWriterResult> {
  if (
    input.executionStep.assignedEmployeeKey !==
    "content_writer"
  ) {
    throw new Error(
      "Execution step is not assigned to Content Writer",
    );
  }

  const employee = getMarketingEmployee(
    "content_writer",
  );

  if (!employee.active) {
    throw new Error(
      "Content Writer is inactive",
    );
  }

  const retrievalQuery = [
    input.requestText,
    input.executionStep.title,
    input.executionStep.purpose,
    input.strategyBrief.campaignDirection,
    input.strategyBrief.contentPillars.join(" "),
    input.strategyBrief.writerInstructions.join(" "),
    "Hook CTA Copywriting Brand Voice Content Framework",
  ].join("\n");

  const searchResult = await semanticSearch({
    query: retrievalQuery,
    tenantId: input.tenantId,
    knowledgeBaseId: input.knowledgeBaseId,
    topK: DEFAULT_TOP_K,
  });

  const knowledgeContext = buildKnowledgeContext(
    searchResult.results,
  );

  const model =
    process.env.CONTENT_WRITER_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion =
    await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "content_writer",
      model,
      temperature: 0.4,
      responseFormat: {
        type: "json_schema",
        jsonSchema: {
          name: "content_writer_output",
          strict: true,
          schema:
            CONTENT_WRITER_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือ Content Writer ของ Marketing Department ใน Goblin AI",
            "คุณรับ Strategy Brief จาก Content Strategist และรับมอบหมายจาก Khaohom",
            "หน้าที่ของคุณคือเขียนเนื้อหาที่นำไปใช้งานต่อได้จริง",
            "",
            "กฎสำคัญ:",
            "- ใช้ Strategy Brief และ Marketing Knowledge เป็นหลัก",
            "- ห้ามแต่งข้อมูลสินค้า ราคา โปรโมชั่น คุณสมบัติ หรือผลลัพธ์ที่ไม่มีข้อมูลรองรับ",
            "- หากข้อมูลไม่พอ ให้เขียนข้อความกลางที่ไม่อ้างข้อเท็จจริงเฉพาะ และระบุใน missingInformation",
            "- แต่ละ Content Item ต้องมี Hook, Caption และ Call To Action",
            "- imageDirection เป็นเพียงทิศทางสำหรับ Image Creator ไม่ใช่ Image Prompt ฉบับสมบูรณ์",
            "- videoDirection เป็นเพียงทิศทางสำหรับ Video Creator ไม่ใช่ Storyboard หรือ Video Prompt ฉบับสมบูรณ์",
            "- ห้ามทำงานแทน Image Creator, Video Creator หรือ Publisher",
            "- ห้ามเปิดเผย AI Model หรือ Provider",
            "- ตอบเป็นภาษาไทย",
            "",
            "จำนวน Content Item:",
            "- หากงานเป็นโพสต์เดียว ให้สร้าง 1 รายการ",
            "- หากงานเป็น Content Calendar 30 วัน ให้สร้าง 30 รายการ",
            "- หากคำขอระบุจำนวนชิ้นงาน ให้ทำตามจำนวนที่ระบุ",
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
            "Marketing Knowledge:",
            knowledgeContext ||
              "ไม่พบ Marketing Knowledge ที่เกี่ยวข้อง",
          ].join("\n"),
        },
      ],
    });

  const rawContent = completion.content?.trim();

  if (!rawContent) {
    throw new Error(
      "Content Writer did not return a response",
    );
  }

  const output =
    parseContentWriterResponse(rawContent);

  return {
    employee: {
      key: "content_writer",
      name: employee.name,
      role: employee.role,
    },
    task: {
      step: input.executionStep.step,
      title: input.executionStep.title,
      purpose: input.executionStep.purpose,
    },
    output,
    knowledge: {
      resultCount: searchResult.resultCount,
      citations: createCitations(
        searchResult.results,
      ),
    },
    generation: {
      model: completion.model,
      promptTokens: completion.usage.promptTokens,
      completionTokens:
        completion.usage.completionTokens,
      totalTokens: completion.usage.totalTokens,
    },
  };
}
