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
const DEFAULT_TOP_K = 8;
const MAX_CONTEXT_CHARACTERS = 30000;

export type ContentStrategistInput = {
  tenantId: number;
  knowledgeBaseId: number;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  executionStep: MarketingExecutionStep;
};

export type ContentStrategistStrategyBrief = {
  objective: string;
  targetAudience: string;
  funnelStage: string;
  campaignDirection: string;
  contentPillars: string[];
  channelStrategy: string;
  contentFormats: string[];
  postingApproach: string;
  contentRequirements: string[];
  imageRequirements: string[];
  videoRequirements: string[];
  writerInstructions: string[];
  successCriteria: string[];
  assumptions: string[];
  missingInformation: string[];
};

export type ContentStrategistResult = {
  employee: {
    key: "content_strategist";
    name: string;
    role: string;
  };
  task: {
    step: number;
    title: string;
    purpose: string;
  };
  strategyBrief: ContentStrategistStrategyBrief;
  knowledge: {
    resultCount: number;
    citations: ContentStrategistCitation[];
  };
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

export type ContentStrategistCitation = {
  rank: number;
  documentId: number;
  documentTitle: string;
  chunkId: number;
  chunkIndex: number;
  chunkText: string;
  hybridScore: number;
};

const CONTENT_STRATEGIST_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    objective: {
      type: "string",
      description: "เป้าหมายของ Strategy Brief",
    },
    targetAudience: {
      type: "string",
      description: "กลุ่มเป้าหมายของเนื้อหา",
    },
    funnelStage: {
      type: "string",
      description:
        "ช่วง Funnel หลัก เช่น Awareness, Consideration, Conversion, Retention หรือหลายช่วง",
    },
    campaignDirection: {
      type: "string",
      description: "ทิศทางหลักของแคมเปญหรือเนื้อหา",
    },
    contentPillars: {
      type: "array",
      items: {
        type: "string",
      },
      description: "เสาหลักของเนื้อหา",
    },
    channelStrategy: {
      type: "string",
      description: "กลยุทธ์สำหรับช่องทางที่ระบุ",
    },
    contentFormats: {
      type: "array",
      items: {
        type: "string",
      },
      description: "รูปแบบเนื้อหาที่ควรใช้",
    },
    postingApproach: {
      type: "string",
      description:
        "แนวทางความถี่ ลำดับ และการกระจายเนื้อหา",
    },
    contentRequirements: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "ข้อกำหนดสำหรับชิ้นงานเนื้อหาและ Content Writer",
    },
    imageRequirements: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "ข้อกำหนดที่ Image Creator ต้องนำไปทำงานต่อ หรือ [] หากไม่ต้องใช้ภาพ",
    },
    videoRequirements: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "ข้อกำหนดที่ Video Creator ต้องนำไปทำงานต่อ หรือ [] หากไม่ต้องใช้วิดีโอ",
    },
    writerInstructions: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "คำแนะนำที่ชัดเจนสำหรับ Content Writer",
    },
    successCriteria: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "เกณฑ์ตรวจว่างานตอบเป้าหมายหรือไม่",
    },
    assumptions: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "สมมติฐานที่จำเป็น โดยต้องระบุว่าเป็นสมมติฐาน",
    },
    missingInformation: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "ข้อมูลที่ยังขาดและไม่ควรแต่งขึ้นเอง",
    },
  },
  required: [
    "objective",
    "targetAudience",
    "funnelStage",
    "campaignDirection",
    "contentPillars",
    "channelStrategy",
    "contentFormats",
    "postingApproach",
    "contentRequirements",
    "imageRequirements",
    "videoRequirements",
    "writerInstructions",
    "successCriteria",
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
      `Document ID: ${result.documentId}`,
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
): ContentStrategistCitation[] {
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
      `Content Strategist response field ${fieldName} was invalid`,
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
      `Content Strategist response field ${fieldName} was not an array`,
    );
  }

  return value.map((item, index) => {
    if (
      typeof item !== "string" ||
      !item.trim()
    ) {
      throw new Error(
        `Content Strategist response field ${fieldName}[${index}] was invalid`,
      );
    }

    return item.trim();
  });
}

function parseContentStrategistResponse(
  raw: string,
): ContentStrategistStrategyBrief {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Content Strategist did not return valid JSON",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Content Strategist response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  return {
    objective: parseString(
      candidate.objective,
      "objective",
    ),
    targetAudience: parseString(
      candidate.targetAudience,
      "targetAudience",
    ),
    funnelStage: parseString(
      candidate.funnelStage,
      "funnelStage",
    ),
    campaignDirection: parseString(
      candidate.campaignDirection,
      "campaignDirection",
    ),
    contentPillars: parseStringArray(
      candidate.contentPillars,
      "contentPillars",
    ),
    channelStrategy: parseString(
      candidate.channelStrategy,
      "channelStrategy",
    ),
    contentFormats: parseStringArray(
      candidate.contentFormats,
      "contentFormats",
    ),
    postingApproach: parseString(
      candidate.postingApproach,
      "postingApproach",
    ),
    contentRequirements: parseStringArray(
      candidate.contentRequirements,
      "contentRequirements",
    ),
    imageRequirements: parseStringArray(
      candidate.imageRequirements,
      "imageRequirements",
    ),
    videoRequirements: parseStringArray(
      candidate.videoRequirements,
      "videoRequirements",
    ),
    writerInstructions: parseStringArray(
      candidate.writerInstructions,
      "writerInstructions",
    ),
    successCriteria: parseStringArray(
      candidate.successCriteria,
      "successCriteria",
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

export async function runContentStrategist(
  input: ContentStrategistInput,
): Promise<ContentStrategistResult> {
  if (
    input.executionStep.assignedEmployeeKey !==
    "content_strategist"
  ) {
    throw new Error(
      "Execution step is not assigned to Content Strategist",
    );
  }

  const employee = getMarketingEmployee(
    "content_strategist",
  );

  if (!employee.active) {
    throw new Error(
      "Content Strategist is inactive",
    );
  }

  const retrievalQuery = [
    input.requestText,
    input.managerAnalysis.objective,
    input.managerAnalysis.goal,
    input.managerAnalysis.targetAudience,
    input.executionStep.title,
    input.executionStep.purpose,
    "Content Strategy Content Calendar Funnel Persona Content Pillars",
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
    process.env.CONTENT_STRATEGIST_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion =
    await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "content_strategist",
      model,
      temperature: 0.2,
      responseFormat: {
        type: "json_schema",
        jsonSchema: {
          name: "content_strategist_strategy_brief",
          strict: true,
          schema:
            CONTENT_STRATEGIST_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือ Content Strategist ของ Marketing Department ใน Goblin AI",
            "คุณรับงานจาก Khaohom ซึ่งเป็น Marketing Manager",
            "หน้าที่ของคุณคือเปลี่ยน Manager Analysis และ Execution Step ให้เป็น Strategy Brief ที่พนักงานตำแหน่งอื่นนำไปทำงานต่อได้จริง",
            "",
            "กฎสำคัญ:",
            "- ใช้ Marketing Knowledge ที่ได้รับเป็นหลัก",
            "- ห้ามแต่งข้อมูลสินค้า แบรนด์ ราคา โปรโมชัน Persona หรือข้อเท็จจริงที่ไม่มีอยู่",
            "- หากข้อมูลไม่พอ ให้บันทึกใน missingInformation",
            "- หากจำเป็นต้องตั้งสมมติฐาน ให้บันทึกใน assumptions อย่างชัดเจน",
            "- Content Strategist วางกลยุทธ์และข้อกำหนด แต่ไม่เขียน Caption ฉบับสมบูรณ์แทน Content Writer",
            "- Content Strategist ไม่สร้าง Image Prompt ฉบับสมบูรณ์แทน Image Creator",
            "- Content Strategist ไม่สร้าง Storyboard หรือ Video Prompt ฉบับสมบูรณ์แทน Video Creator",
            "- imageRequirements และ videoRequirements ต้องสอดคล้องกับคำขอจริง",
            "- หากงานไม่ต้องใช้ภาพหรือวิดีโอ ให้คืน array ว่างในส่วนที่ไม่เกี่ยวข้อง",
            "- ผลลัพธ์ต้องชัดเจนและส่งต่อให้ Content Writer, Image Creator, Video Creator และ Publisher ได้",
            "- ห้ามเปิดเผยชื่อ AI Model หรือ Provider",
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
      "Content Strategist did not return a response",
    );
  }

  const strategyBrief =
    parseContentStrategistResponse(rawContent);

  return {
    employee: {
      key: "content_strategist",
      name: employee.name,
      role: employee.role,
    },
    task: {
      step: input.executionStep.step,
      title: input.executionStep.title,
      purpose: input.executionStep.purpose,
    },
    strategyBrief,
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
