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
  // Set only when the QA pipeline (เหนือ/พลอย/มะลิ) bounced this step back
  // for a redo -- appended to the prompt so the regenerated output actually
  // addresses what the gate flagged, instead of repeating the same mistake.
  revisionFeedback?: string;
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

const CONTENT_ITEM_JSON_SCHEMA = {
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
} as const;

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
      items: CONTENT_ITEM_JSON_SCHEMA,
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

const REVISE_CONTENT_ITEM_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    revisedItem: CONTENT_ITEM_JSON_SCHEMA,
  },
  required: ["revisedItem"],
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

function parseContentItem(
  rawItem: unknown,
  fieldPrefix: string,
): ContentWriterItem {
  if (
    typeof rawItem !== "object" ||
    rawItem === null
  ) {
    throw new Error(
      `Content Writer ${fieldPrefix} was invalid`,
    );
  }

  const item = rawItem as Record<string, unknown>;

  const sequence =
    typeof item.sequence === "number" &&
    Number.isSafeInteger(item.sequence) &&
    item.sequence > 0
      ? item.sequence
      : null;

  if (sequence === null) {
    throw new Error(
      `Content Writer ${fieldPrefix}.sequence was invalid`,
    );
  }

  return {
    sequence,
    title: parseString(
      item.title,
      `${fieldPrefix}.title`,
    ),
    funnelStage: parseString(
      item.funnelStage,
      `${fieldPrefix}.funnelStage`,
    ),
    contentPillar: parseString(
      item.contentPillar,
      `${fieldPrefix}.contentPillar`,
    ),
    format: parseString(
      item.format,
      `${fieldPrefix}.format`,
    ),
    hook: parseString(
      item.hook,
      `${fieldPrefix}.hook`,
    ),
    caption: parseString(
      item.caption,
      `${fieldPrefix}.caption`,
    ),
    callToAction: parseString(
      item.callToAction,
      `${fieldPrefix}.callToAction`,
    ),
    imageDirection: parseNullableString(
      item.imageDirection,
      `${fieldPrefix}.imageDirection`,
    ),
    videoDirection: parseNullableString(
      item.videoDirection,
      `${fieldPrefix}.videoDirection`,
    ),
  };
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
      (rawItem, index): ContentWriterItem =>
        parseContentItem(
          rawItem,
          `contentItems[${index}]`,
        ),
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

const REQUESTED_COUNT_PATTERN =
  /(\d+)\s*(?:ชิ้นงาน|ชิ้น|content|posts?|pieces?|items?)|(?:ชิ้นงาน|ชิ้น|content|posts?|pieces?|items?)[^\d]{0,10}(\d+)/i;

const MAX_REASONABLE_REQUESTED_COUNT = 100;

/**
 * Best-effort extraction of an explicit item count from the Owner's free
 * text request (e.g. "ช่วยทำ content ให้ 3 content" -> 3). Returns null on
 * no confident number/keyword pairing -- callers must never enforce a
 * count they can't derive with reasonable confidence, since a wrong guess
 * (matching an unrelated number elsewhere in the text) would silently drop
 * or wrongly cap real content.
 */
export function parseRequestedContentCount(
  requestText: string,
): number | null {
  const match = requestText.match(REQUESTED_COUNT_PATTERN);

  if (!match) {
    return null;
  }

  const raw = match[1] ?? match[2];
  const parsed = Number(raw);

  return Number.isSafeInteger(parsed) &&
    parsed > 0 &&
    parsed <= MAX_REASONABLE_REQUESTED_COUNT
    ? parsed
    : null;
}

/**
 * Truncates an over-generated batch down to the Owner's explicitly stated
 * count, keeping the lowest-numbered sequences -- enforced here in code
 * because the system prompt's "follow the requested count" instruction
 * (see the "จำนวน Content Item" rules above) is unenforced natural
 * language the model can silently ignore, especially when retrieved
 * Marketing Knowledge about content mix (e.g. "include one Case Study")
 * nudges it to add an uninstructed extra item. See AGENTS.md bug report:
 * an Owner who explicitly asked for 3 items received 4. Never pads a
 * short batch -- there's no way to fabricate real content for a missing
 * item, so an under-count is left as-is (a real gap the Owner can ask for
 * a revision on) rather than invented.
 */
export function enforceRequestedContentCount(
  items: ContentWriterItem[],
  requestedCount: number | null,
): ContentWriterItem[] {
  if (
    requestedCount === null ||
    items.length <= requestedCount
  ) {
    return items;
  }

  return [...items]
    .sort((a, b) => a.sequence - b.sequence)
    .slice(0, requestedCount);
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

function parseReviseContentItemResponse(
  raw: string,
  expectedSequence: number,
): ContentWriterItem {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Content Writer did not return valid JSON for the revision",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Content Writer revision response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  const revisedItem = parseContentItem(
    candidate.revisedItem,
    "revisedItem",
  );

  // The sequence identifies which row in content_items this overwrites --
  // trust the caller's target, not whatever the model echoed back, so a
  // model slip can't silently retarget a different item.
  return { ...revisedItem, sequence: expectedSequence };
}

export type ReviseContentItemInput = {
  tenantId: number;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  strategyBrief: ContentStrategistStrategyBrief;
  targetItem: ContentWriterItem;
  siblingItems: ContentWriterItem[];
  revisionNote: string;
};

export type ReviseContentItemResult = {
  item: ContentWriterItem;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

/**
 * Revises exactly one Content Item in place, using the sibling items only
 * as consistency context -- the Owner asked to fix one piece, not
 * regenerate the whole batch, so the other items must come back
 * byte-for-byte unrelated to whatever this call returns (callers should
 * only persist `item`, never touch the siblings).
 */
export async function reviseContentItem(
  input: ReviseContentItemInput,
): Promise<ReviseContentItemResult> {
  const employee = getMarketingEmployee(
    "content_writer",
  );

  if (!employee.active) {
    throw new Error(
      "Content Writer is inactive",
    );
  }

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
          name: "content_writer_revision",
          strict: true,
          schema:
            REVISE_CONTENT_ITEM_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือ Content Writer ของ Marketing Department ใน Goblin AI",
            "Owner ขอให้แก้ไข Content Item เพียง 1 ชิ้นจากชุดที่คุณเคยเขียนไว้แล้ว",
            "",
            "กฎสำคัญ:",
            "- แก้ไขเฉพาะ Content Item ที่ระบุเท่านั้น ห้ามเปลี่ยน sequence",
            "- ใช้ Content Item อื่นในชุดเดียวกันเป็น context เพื่อรักษาความสอดคล้องของน้ำเสียงและทิศทาง แต่ห้ามคัดลอกหรือเปลี่ยนแปลงชิ้นอื่น",
            "- ทำตามคำขอแก้ไขของ Owner ให้ตรงประเด็นที่สุด",
            "- ใช้ Strategy Brief เป็นกรอบหลักเช่นเดิม ห้ามแต่งข้อมูลสินค้า ราคา โปรโมชั่น หรือคุณสมบัติที่ไม่มีข้อมูลรองรับ",
            "- ทุก Content Item ต้องมี Hook, Caption และ Call To Action",
            "- imageDirection และ videoDirection เป็นเพียงทิศทาง ไม่ใช่ Prompt ฉบับสมบูรณ์",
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
            "Strategy Brief:",
            JSON.stringify(
              input.strategyBrief,
              null,
              2,
            ),
            "",
            "Content Item ที่ต้องแก้ไข:",
            JSON.stringify(
              input.targetItem,
              null,
              2,
            ),
            "",
            "Content Item อื่นในชุดเดียวกัน (context เท่านั้น ห้ามแก้ไข):",
            JSON.stringify(
              input.siblingItems,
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
      "Content Writer did not return a revision",
    );
  }

  const item = parseReviseContentItemResponse(
    rawContent,
    input.targetItem.sequence,
  );

  return {
    item,
    generation: {
      model: completion.model,
      promptTokens: completion.usage.promptTokens,
      completionTokens:
        completion.usage.completionTokens,
      totalTokens: completion.usage.totalTokens,
    },
  };
}
