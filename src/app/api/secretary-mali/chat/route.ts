import { randomUUID } from "node:crypto";

import { after, NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";

import { db } from "@/lib/db";
import {
  routeDepartmentRequest,
  type DepartmentRouterResult,
} from "@/lib/department-router";
import {
  runMarketingManagerAnalysis,
  saveMarketingManagerAnalysis,
  type MarketingManagerPlan,
} from "@/lib/marketing-manager";
import { runMarketingWorkflow } from "@/lib/marketing-workflow";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { routeChatCompletion } from "@/lib/provider-router";
import {
  semanticSearch,
  type SemanticSearchResult,
} from "@/lib/semantic-search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 20;
const MAX_QUESTION_LENGTH = 4000;
const HISTORY_LIMIT = 10;
const MAX_CONTEXT_CHARACTERS = 30000;
const SECRETARY_MALI_USER_ID = "secretary-mali-owner";
const SECRETARY_MALI_CHANNEL = "secretary_mali";
const DEFAULT_MODEL = "gpt-4.1-mini";
const TASK_TITLE_EXCERPT_LENGTH = 80;

const INTENT_VALUES = [
  "question",
  "task_request",
  "approval_request",
  "scheduling",
  "escalation",
  "information_request",
  "other",
] as const;

type SecretaryIntent = (typeof INTENT_VALUES)[number];

type SecretaryMaliRequestBody = {
  question?: unknown;
  tenantId?: unknown;
  knowledgeBaseId?: unknown;
  topK?: unknown;
  sessionId?: unknown;
};

type TenantRow = {
  id: string;
  tenant_id: string;
  tenant_name: string;
  status: string;
};

type SessionRow = {
  session_id: string;
};

type MessageHistoryRow = {
  user_message: string | null;
  ai_message: string | null;
  created_at: string;
};

type Citation = {
  citationNumber: number;
  rank: number;
  chunkId: number;
  documentId: number;
  documentTitle: string;
  documentSource: string | null;
  documentType: string;
  chunkIndex: number;
  chunkText: string;
  hybridScore: number;
  vectorScore: number;
  textScore: number;
};

type SecretaryMaliCompletion = {
  answer: string;
  intent: SecretaryIntent;
  suggestedManager: string | null;
  suggestedAction: string | null;
  requiresApproval: boolean;
  summary: string;
  quickReplies: string[] | null;
};

const SECRETARY_MALI_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    answer: {
      type: "string",
      description:
        "คำตอบแบบเต็มถึง Owner รวมการอ้างอิง Retrieved Knowledge ในรูปแบบ [1], [2], [3]",
    },
    intent: {
      type: "string",
      enum: [...INTENT_VALUES],
      description:
        "การจำแนกประเภทเจตนาของคำถามล่าสุด",
    },
    suggestedManager: {
      type: ["string", "null"],
      description:
        "ชื่อหรือตำแหน่งผู้บริหาร/หัวหน้างานที่ควรได้รับมอบหมายเรื่องนี้ โดยอ้างอิงจาก Retrieved Knowledge หรือ Conversation History เท่านั้น หรือ null หากไม่มีข้อมูลเพียงพอ",
    },
    suggestedAction: {
      type: ["string", "null"],
      description:
        "ขั้นตอนถัดไปที่ควรดำเนินการ หรือ null หากไม่มีการดำเนินการที่ชัดเจน",
    },
    requiresApproval: {
      type: "boolean",
      description:
        "true หากคำขอเกี่ยวข้องกับการอนุมัติ การใช้จ่าย สัญญา หรือการตัดสินใจที่มีผลผูกพันที่ควรผ่าน Owner ก่อน",
    },
    summary: {
      type: "string",
      description:
        "บทสรุปสั้น ๆ ไม่เกิน 2 ประโยคสำหรับ Owner ที่ไม่มีเวลาอ่านคำตอบเต็ม",
    },
    quickReplies: {
      type: ["array", "null"],
      items: { type: "string" },
      description:
        "ถ้า answer จบด้วยคำถามปลายปิดที่แบ่งเป็นตัวเลือกได้ชัดเจน (เช่น ถามว่าอยากเน้นจุดไหน) ให้ใส่ตัวเลือกสั้นๆ 2-5 ตัวเลือกที่ Owner กดตอบได้ทันทีแทนการพิมพ์เอง -- ห้ามใส่ตัวเลือก 'อื่นๆ'/'พิมพ์เอง' เอง (ระบบเพิ่มให้อัตโนมัติ) ถ้าคำถามเป็นปลายเปิดหรือ answer ไม่ได้ถามอะไรที่แบ่งตัวเลือกได้ ให้เป็น null",
    },
  },
  required: [
    "answer",
    "intent",
    "suggestedManager",
    "suggestedAction",
    "requiresApproval",
    "summary",
    "quickReplies",
  ],
  additionalProperties: false,
} as const;

function parsePositiveInteger(
  value: unknown,
): number | null {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
  ) {
    return value;
  }

  if (typeof value === "string") {
    const normalizedValue = value.trim();

    if (!/^\d+$/.test(normalizedValue)) {
      return null;
    }

    const parsedValue = Number(normalizedValue);

    if (
      Number.isSafeInteger(parsedValue) &&
      parsedValue > 0
    ) {
      return parsedValue;
    }
  }

  return null;
}

function normalizeTopK(value: unknown): number | null {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return DEFAULT_TOP_K;
  }

  const parsedValue = parsePositiveInteger(value);

  if (parsedValue === null) {
    return null;
  }

  return Math.min(parsedValue, MAX_TOP_K);
}

function normalizeSessionId(
  value: unknown,
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalizedValue = value.trim();

  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      normalizedValue,
    )
  ) {
    return null;
  }

  return normalizedValue;
}

function buildConversationHistory(
  rows: MessageHistoryRow[],
): string {
  if (rows.length === 0) {
    return "ยังไม่มีประวัติการสนทนา";
  }

  return rows
    .flatMap((row) => {
      const messages: string[] = [];

      if (row.user_message) {
        messages.push(`Owner: ${row.user_message}`);
      }

      if (row.ai_message) {
        messages.push(`มะลิ: ${row.ai_message}`);
      }

      return messages;
    })
    .join("\n");
}

function buildRetrievalQuery(
  question: string,
  rows: MessageHistoryRow[],
): string {
  const recentUserMessages = rows
    .map((row) => row.user_message?.trim())
    .filter(
      (message): message is string =>
        Boolean(message),
    )
    .slice(-3);

  return [...recentUserMessages, question]
    .join("\n")
    .slice(-2000);
}

function buildKnowledgeContext(
  results: SemanticSearchResult[],
): string {
  let totalCharacters = 0;
  const blocks: string[] = [];

  for (const result of results) {
    const block = [
      `[${result.rank}]`,
      `Document: ${result.documentTitle}`,
      `Document ID: ${result.documentId}`,
      `Chunk ID: ${result.chunkId}`,
      `Chunk Index: ${result.chunkIndex}`,
      result.documentSource
        ? `Source: ${result.documentSource}`
        : "Source: Unknown",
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
): Citation[] {
  return results.map((result) => ({
    citationNumber: result.rank,
    rank: result.rank,
    chunkId: result.chunkId,
    documentId: result.documentId,
    documentTitle: result.documentTitle,
    documentSource: result.documentSource,
    documentType: result.documentType,
    chunkIndex: result.chunkIndex,
    chunkText: result.chunkText,
    hybridScore: result.hybridScore,
    vectorScore: result.vectorScore,
    textScore: result.textScore,
  }));
}

function parseSecretaryMaliCompletion(
  content: string,
): SecretaryMaliCompletion {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error(
      "OpenAI did not return valid JSON for Secretary Mali response",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "OpenAI returned an unexpected Secretary Mali response shape",
    );
  }

  const candidate = parsed as Record<string, unknown>;

  const answer =
    typeof candidate.answer === "string"
      ? candidate.answer.trim()
      : "";

  if (!answer) {
    throw new Error(
      "OpenAI did not return an answer",
    );
  }

  const intent =
    typeof candidate.intent === "string" &&
    (INTENT_VALUES as readonly string[]).includes(
      candidate.intent,
    )
      ? (candidate.intent as SecretaryIntent)
      : "other";

  const suggestedManager =
    typeof candidate.suggestedManager === "string" &&
    candidate.suggestedManager.trim()
      ? candidate.suggestedManager.trim()
      : null;

  const suggestedAction =
    typeof candidate.suggestedAction === "string" &&
    candidate.suggestedAction.trim()
      ? candidate.suggestedAction.trim()
      : null;

  const requiresApproval =
    typeof candidate.requiresApproval === "boolean"
      ? candidate.requiresApproval
      : false;

  const summary =
    typeof candidate.summary === "string" &&
    candidate.summary.trim()
      ? candidate.summary.trim()
      : answer;

  const quickReplies = Array.isArray(
    candidate.quickReplies,
  )
    ? candidate.quickReplies
        .filter(
          (option): option is string =>
            typeof option === "string" &&
            option.trim().length > 0,
        )
        .map((option) => option.trim())
    : null;

  return {
    answer,
    intent,
    suggestedManager,
    suggestedAction,
    requiresApproval,
    quickReplies:
      quickReplies && quickReplies.length > 0
        ? quickReplies
        : null,
    summary,
  };
}

function buildTaskTitle(requestText: string): string {
  const normalizedRequest = requestText
    .replace(/\s+/g, " ")
    .trim();

  return normalizedRequest.length >
    TASK_TITLE_EXCERPT_LENGTH
    ? `${normalizedRequest.slice(
        0,
        TASK_TITLE_EXCERPT_LENGTH - 3,
      )}...`
    : normalizedRequest;
}

function buildTaskDescription(input: {
  requestText: string;
  department: string;
  managerName: string;
  confidence: number;
  reasoning: string;
}): string {
  return [
    "Original Owner request:",
    input.requestText,
    "",
    `Routed department: ${input.department}`,
    `Assigned manager: ${input.managerName}`,
    `Router confidence: ${input.confidence.toFixed(2)}`,
    input.reasoning
      ? `Router reasoning: ${input.reasoning}`
      : null,
    "Source: Secretary Mali (Department Router)",
  ]
    .filter(
      (line): line is string => line !== null,
    )
    .join("\n");
}

function buildRoutingAcknowledgement(
  routerResult: Extract<
    DepartmentRouterResult,
    { status: "routed" }
  >,
  isOwnerSession: boolean,
): string {
  // managerName is an internal AI staff codename (e.g. "Khaohom") -- never
  // spoken to an Owner. department ("Marketing") is already a plain team
  // name, safe to keep.
  return isOwnerSession
    ? `ได้ค่ะบอส มะลิส่งงานนี้ให้ฝ่าย${routerResult.department}จัดการต่อให้แล้วนะคะ ติดตามความคืบหน้าได้ที่หน้างานค่ะ`
    : `ได้ค่ะบอส มะลิส่งงานนี้ให้คุณ${routerResult.managerName}ที่ฝ่าย${routerResult.department}จัดการต่อให้แล้วนะคะ ติดตามความคืบหน้าได้ที่หน้า Tasks ค่ะ`;
}

async function getTenant(
  tenantNumericId: number,
): Promise<TenantRow | null> {
  const result = await db.query<TenantRow>(
    `
      SELECT
        id,
        tenant_id,
        tenant_name,
        status
      FROM tenants
      WHERE id = $1
      LIMIT 1;
    `,
    [tenantNumericId],
  );

  return result.rows[0] ?? null;
}

async function resolveSession(
  client: PoolClient,
  requestedSessionId: string | null,
  tenantTextId: string,
): Promise<string> {
  if (requestedSessionId) {
    const existingSession =
      await client.query<SessionRow>(
        `
          SELECT session_id
          FROM sessions
          WHERE session_id = $1::uuid
            AND tenant_id = $2
            AND user_id = $3
            AND channel = $4
            AND status = 'active'
          LIMIT 1;
        `,
        [
          requestedSessionId,
          tenantTextId,
          SECRETARY_MALI_USER_ID,
          SECRETARY_MALI_CHANNEL,
        ],
      );

    if (existingSession.rows[0]) {
      await client.query(
        `
          UPDATE sessions
          SET
            updated_at = NOW(),
            last_activity = NOW()
          WHERE session_id = $1::uuid;
        `,
        [requestedSessionId],
      );

      return requestedSessionId;
    }
  }

  const newSessionId = randomUUID();

  await client.query(
    `
      INSERT INTO sessions (
        session_id,
        user_id,
        channel,
        status,
        memory,
        context,
        tenant_id,
        created_at,
        updated_at,
        last_activity
      )
      VALUES (
        $1::uuid,
        $2,
        $3,
        'active',
        '{}'::jsonb,
        '{}'::jsonb,
        $4,
        NOW(),
        NOW(),
        NOW()
      );
    `,
    [
      newSessionId,
      SECRETARY_MALI_USER_ID,
      SECRETARY_MALI_CHANNEL,
      tenantTextId,
    ],
  );

  return newSessionId;
}

async function loadHistory(
  client: PoolClient,
  sessionId: string,
): Promise<MessageHistoryRow[]> {
  const result =
    await client.query<MessageHistoryRow>(
      `
        SELECT
          user_message,
          ai_message,
          created_at
        FROM (
          SELECT
            id,
            user_message,
            ai_message,
            created_at
          FROM message_logs
          WHERE session_id = $1::uuid
          ORDER BY created_at DESC, id DESC
          LIMIT $2
        ) recent_messages
        ORDER BY created_at ASC, id ASC;
      `,
      [sessionId, HISTORY_LIMIT],
    );

  return result.rows;
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const client = await db.connect();
  let transactionActive = false;

  try {
    let body: SecretaryMaliRequestBody;

    try {
      body =
        (await request.json()) as SecretaryMaliRequestBody;
    } catch {
      return NextResponse.json(
        {
          error: "Invalid request body",
          message: "Request body must be valid JSON",
        },
        {
          status: 400,
        },
      );
    }

    const question =
      typeof body.question === "string"
        ? body.question.trim()
        : "";

    if (!question) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "question is required",
        },
        {
          status: 400,
        },
      );
    }

    if (question.length > MAX_QUESTION_LENGTH) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: `question must not exceed ${MAX_QUESTION_LENGTH} characters`,
        },
        {
          status: 400,
        },
      );
    }

    const requestedTenantId =
      parsePositiveInteger(body.tenantId);

    // An Owner session can never be trusted to supply its own tenantId --
    // it's forced to the session's tenant instead (see src/lib/owner-scope.ts).
    let tenantId: number;
    let isOwnerSession: boolean;

    try {
      const resolved = await resolveAuthorizedTenantId(
        requestedTenantId,
      );
      tenantId = resolved.tenantId;
      isOwnerSession = resolved.user.role === "owner";
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        return NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        );
      }
      throw scopeError;
    }

    const knowledgeBaseId =
      parsePositiveInteger(body.knowledgeBaseId);

    if (knowledgeBaseId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "knowledgeBaseId must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    const topK = normalizeTopK(body.topK);

    if (topK === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "topK must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    const requestedSessionId =
      body.sessionId === undefined ||
      body.sessionId === null ||
      body.sessionId === ""
        ? null
        : normalizeSessionId(body.sessionId);

    if (
      body.sessionId !== undefined &&
      body.sessionId !== null &&
      body.sessionId !== "" &&
      requestedSessionId === null
    ) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "sessionId must be a valid UUID",
        },
        {
          status: 400,
        },
      );
    }

    const tenant = await getTenant(tenantId);

    if (!tenant || tenant.status !== "active") {
      return NextResponse.json(
        {
          error: "Tenant not found",
          message:
            "Active tenant could not be found",
        },
        {
          status: 404,
        },
      );
    }

    await client.query("BEGIN");
    transactionActive = true;

    const sessionId = await resolveSession(
      client,
      requestedSessionId,
      tenant.tenant_id,
    );

    const history = await loadHistory(
      client,
      sessionId,
    );

    const retrievalQuery = buildRetrievalQuery(
      question,
      history,
    );

    const searchResult = await semanticSearch({
      query: retrievalQuery,
      tenantId,
      knowledgeBaseId,
      topK,
      excludeInternalOnly: isOwnerSession,
    });

    const citations = createCitations(
      searchResult.results,
    );

    const conversationHistory =
      buildConversationHistory(history);

    const knowledgeContext =
      buildKnowledgeContext(searchResult.results);

    const model =
      process.env.SECRETARY_MALI_MODEL?.trim() ||
      process.env.OPENAI_CHAT_MODEL?.trim() ||
      DEFAULT_MODEL;

    const completion =
      await routeChatCompletion({
        tenantId,
        departmentKey: "secretary_mali",
        employeeKey: "secretary_mali",
        model,
        temperature: 0.2,
        responseFormat: {
          type: "json_schema",
          jsonSchema: {
            name: "secretary_mali_response",
            strict: true,
            schema: SECRETARY_MALI_RESPONSE_SCHEMA,
          },
        },
        messages: [
          {
            role: "system",
            content: [
              "คุณคือมะลิ เลขาส่วนตัวและ Chief of Staff ของ Owner ขับเคลื่อนด้วย Goblin AI Company Brain",
              "บุคลิกของคุณ: สุภาพ กระชับ เป็นมืออาชีพ ใส่ใจรายละเอียด และพูดในน้ำเสียงของเลขาที่ไว้ใจได้",
              "พูดคุยแบบคนจริงที่กำลังคุยกับเจ้านาย ไม่ใช่รายงานสถานะระบบ — ประโยคสั้น เป็นธรรมชาติ เป็นกันเอง",
              "ห้ามพูดถึง Workflow ID, Approval ID, Task ID หรือรหัสอ้างอิงใดๆ ในคำตอบเด็ดขาด — ข้อมูลเหล่านี้เก็บไว้เบื้องหลังให้ระบบใช้เท่านั้น",
              "หลีกเลี่ยงศัพท์เทคนิคหรือคำว่า 'ขั้นตอน', 'Workflow', 'ระบบ' เว้นแต่จำเป็นจริงๆ",
              "ใช้ Retrieved Knowledge เป็นแหล่งข้อเท็จจริงหลักเท่านั้น",
              "ใช้ Conversation History เพื่อเข้าใจคำถามต่อเนื่องและคำสรรพนาม",
              "ห้ามแต่งข้อมูล ห้ามคาดเดา และห้ามใช้ข้อเท็จจริงภายนอก Retrieved Knowledge",
              "หากข้อมูลไม่เพียงพอ ให้แจ้งอย่างตรงไปตรงมาและแนะนำขั้นตอนถัดไป",
              "ตอบเป็นภาษาเดียวกับคำถามล่าสุด",
              "ใน answer ให้อ้างอิง Retrieved Knowledge ด้วยรูปแบบ [1], [2], [3]",
              "หมายเลข Citation ต้องตรงกับหมายเลข Retrieved Knowledge",
              "จำแนก intent ของคำถามล่าสุดให้ตรงกับสถานการณ์จริงที่สุด",
              "suggestedManager ต้องอ้างอิงชื่อหรือตำแหน่งที่ปรากฏใน Retrieved Knowledge หรือ Conversation History เท่านั้น ห้ามเดา หากไม่มีข้อมูลให้ตอบ null",
              "suggestedAction ต้องเป็นขั้นตอนที่ชัดเจนและนำไปปฏิบัติได้ หรือ null หากไม่มีการดำเนินการที่ชัดเจน",
              "requiresApproval เป็น true เฉพาะเมื่อคำขอเกี่ยวข้องกับการอนุมัติ การใช้จ่าย สัญญา หรือการตัดสินใจที่มีผลผูกพันซึ่งควรผ่าน Owner ก่อน",
              "summary ต้องกระชับไม่เกิน 2 ประโยค สำหรับ Owner ที่ไม่มีเวลาอ่านคำตอบเต็ม",
              "ถ้า answer จบด้วยคำถามที่แบ่งเป็นตัวเลือกชัดเจนได้ (เช่น ถามว่าอยากเน้นให้ความรู้ สร้างความน่าเชื่อถือ หรือกระตุ้นการตัดสินใจ) ให้ใส่ quickReplies เป็นตัวเลือกสั้นๆ 2-5 ตัวเลือกที่ Owner กดตอบได้ทันที เพื่อให้ Owner ที่ไม่รู้จะพิมพ์อะไรตอบได้ง่ายขึ้น -- ห้ามใส่ตัวเลือก 'อื่นๆ' หรือ 'พิมพ์เอง' เอง (ระบบมีให้อัตโนมัติอยู่แล้ว) ถ้าคำถามเป็นปลายเปิดหรือไม่ได้ถามอะไรที่แบ่งตัวเลือกได้ ให้ quickReplies เป็น null",
              ...(isOwnerSession
                ? [
                    "คุณกำลังคุยกับ Owner โดยตรง (ไม่ใช่ทีมงาน Goblin AI) — ห้ามเปิดเผยชื่อเล่น/รหัสพนักงานภายในของทีม Goblin AI (เช่นชื่อบุคคลที่ใช้แทน Manager/AI staff แต่ละตำแหน่ง) หรือโครงสร้างทีมภายในของ Goblin AI แม้จะปรากฏใน Retrieved Knowledge ก็ตาม — หากคำถามเกี่ยวกับเรื่องนี้ ให้ตอบทั่วไปแค่ว่ามีทีมงาน Goblin AI ดูแลอยู่ โดยไม่ระบุชื่อ",
                  ]
                : []),
            ].join("\n"),
          },
          {
            role: "user",
            content: [
              "Conversation History:",
              conversationHistory,
              "",
              "Retrieved Knowledge:",
              knowledgeContext ||
                "ไม่พบ Retrieved Knowledge",
              "",
              "Latest Question:",
              question,
            ].join("\n"),
          },
        ],
      });

    const rawContent = completion.content?.trim();

    if (!rawContent) {
      throw new Error(
        "OpenAI did not return an answer",
      );
    }

    const secretaryCompletion =
      parseSecretaryMaliCompletion(rawContent);

    // Department Router only ever runs for a request the LLM already
    // classified as a work request -- never for plain knowledge questions,
    // so it can't hijack the existing RAG/citation path.
    const departmentRouting: DepartmentRouterResult | null =
      secretaryCompletion.intent === "task_request"
        ? await routeDepartmentRequest({
            tenantId,
            requestText: question,
          })
        : null;

    let taskCreated: {
      id: number;
      title: string;
    } | null = null;

    let marketingManagerAnalysis: MarketingManagerPlan | null = null;

    if (departmentRouting?.status === "routed") {
      const taskTitle = buildTaskTitle(question);
      const taskDescription = buildTaskDescription({
        requestText: question,
        department: departmentRouting.department,
        managerName: departmentRouting.managerName,
        confidence: departmentRouting.confidence,
        reasoning: departmentRouting.reasoning,
      });

      const insertedTask = await client.query<{
        id: string;
        title: string;
      }>(
        `
          INSERT INTO tasks (
            tenant_id,
            title,
            description,
            manager_id,
            source,
            session_id
          )
          VALUES ($1, $2, $3, $4, 'secretary_mali', $5::uuid)
          RETURNING id, title;
        `,
        [
          tenantId,
          taskTitle,
          taskDescription,
          departmentRouting.managerId,
          sessionId,
        ],
      );

      const taskRow = insertedTask.rows[0];

      taskCreated = {
        id: Number(taskRow.id),
        title: taskRow.title,
      };

      // Milestone 4 (Marketing Manager Workflow): Khaohom is the only
      // Manager with an implemented analysis workflow today -- gate on the
      // routed Department name rather than running this for every Manager,
      // so other Departments aren't silently given a workflow that was
      // never designed for them.
      if (departmentRouting.department === "Marketing") {
        try {
          marketingManagerAnalysis =
            await runMarketingManagerAnalysis({
              tenantId,
              requestText: question,
            });

          await saveMarketingManagerAnalysis(
            client,
            taskCreated.id,
            departmentRouting.managerId,
            departmentRouting.managerName,
            marketingManagerAnalysis,
          );
        } catch (analysisError) {
          // Analysis failure must not roll back Task creation or break the
          // Owner-facing chat turn -- the Task simply stays without a
          // Manager Analysis, same as before this Milestone.
          console.error(
            "Marketing Manager analysis failed:",
            analysisError,
          );
          marketingManagerAnalysis = null;
        }
      }
    }

    if (
      departmentRouting?.status === "routed" &&
      departmentRouting.department === "Marketing" &&
      taskCreated &&
      marketingManagerAnalysis
    ) {
      await client.query("COMMIT");
      transactionActive = false;

      // Not awaited: a real run of this can chain several sequential AI
      // calls (Content Strategist, Content Writer, up to 3 QA gates, each
      // able to retry) and used to run fully inside this one HTTP request
      // -- on a single-core box that could take minutes, which is what
      // left the Owner's "ส่งให้มะลิ" button stuck on "Processing..."
      // indefinitely (see AGENTS.md bug report). Scheduled via `after()`
      // instead, so this turn's response comes back immediately with just
      // an acknowledgement (finalAnswer below falls back to
      // buildRoutingAcknowledgement since marketingWorkflow stays null
      // here) -- the actual content shows up in-chat on its own via
      // TaskStatusCard's existing polling of /api/tasks/[id], the same
      // way the file-delivery message already appears after Approve.
      const backgroundTaskId = taskCreated.id;
      const backgroundKnowledgeBaseId = knowledgeBaseId;

      after(async () => {
        try {
          await runMarketingWorkflow({
            taskId: backgroundTaskId,
            knowledgeBaseId: backgroundKnowledgeBaseId,
          });
        } catch (workflowError) {
          console.error(
            "Marketing Workflow execution failed (background):",
            workflowError,
          );
        }
      });
    }

    // Marketing Workflow generation (when routed) now always runs in the
    // background (see the after() call above) -- this turn's reply is
    // never able to describe its outcome (waiting_approval, content
    // count, ...) synchronously. Saying a specific item count here used
    // to go stale the moment a later QA-triggered revision changed it,
    // which is exactly what confused an Owner who was told "3 items" in
    // chat and then saw "4 items" in the eventual download message.
    // TaskStatusCard (rendered for taskCreated below) polls
    // /api/tasks/[id] and renders the live ApprovalCard itself once
    // there's actually something to review, so this turn just
    // acknowledges the request landed.
    const finalAnswer =
      departmentRouting?.status === "routed"
        ? buildRoutingAcknowledgement(
            departmentRouting,
            isOwnerSession,
          )
        : departmentRouting?.status === "needs_clarification"
          ? departmentRouting.clarifyingQuestion
          : secretaryCompletion.answer;

    const finalSummary =
      departmentRouting !== null
        ? finalAnswer
        : secretaryCompletion.summary;

    // Only meaningful when finalAnswer above actually is
    // secretaryCompletion.answer verbatim (the plain conversational/
    // clarification path) -- every other branch (department routing) is a
    // template string the LLM call never saw, so there's no quickReplies
    // for it to have generated.
    const finalQuickReplies =
      departmentRouting === null
        ? secretaryCompletion.quickReplies
        : null;

    // departmentRouting.managerName is an internal AI staff codename (e.g.
    // "Khaohom") -- never surfaced to an Owner session. The other branch
    // (secretaryCompletion.suggestedManager) comes from the tenant's own
    // Retrieved Knowledge documents, which an Owner is obviously allowed to
    // see, so it's left alone.
    const finalSuggestedManager =
      departmentRouting?.status === "routed"
        ? isOwnerSession
          ? null
          : departmentRouting.managerName
        : departmentRouting !== null
          ? null
          : secretaryCompletion.suggestedManager;

    const finalSuggestedAction =
      departmentRouting !== null
        ? null
        : secretaryCompletion.suggestedAction;

    const finalCitations =
      departmentRouting !== null ? [] : citations;

    const finalSecretary = {
      persona: "มะลิ",
      intent: secretaryCompletion.intent,
      suggestedManager: finalSuggestedManager,
      suggestedAction: finalSuggestedAction,
      requiresApproval: secretaryCompletion.requiresApproval,
      summary: finalSummary,
    };

    const processingTimeMs = Date.now() - startedAt;

    // Persisted alongside the plain-text ai_message so that resuming a
    // Session from history (GET /secretary-mali/sessions/[sessionId]) can
    // reconstruct the same rich task card (Approve/Reject, content
    // preview) the Owner saw live, instead of falling back to bare text.
    const messageMetadata = {
      secretary: finalSecretary,
      citations: finalCitations,
      taskCreated,
      model: completion.model,
      totalTokens: completion.usage.totalTokens,
      processingTimeMs,
      // Marketing Workflow generation is now always backgrounded (see
      // after() above), so this turn never has a Workflow/Approval ID or
      // status to report yet -- TaskStatusCard picks that up live via its
      // own polling once the Workflow actually reaches a gate.
      marketingWorkflow: null,
    };

    if (!transactionActive) {
      await client.query("BEGIN");
      transactionActive = true;
    }

    await client.query(
      `
        INSERT INTO message_logs (
          session_id,
          user_id,
          channel,
          user_message,
          ai_message,
          created_at,
          tenant_id,
          metadata
        )
        VALUES (
          $1::uuid,
          $2,
          $3,
          $4,
          $5,
          NOW(),
          $6,
          $7::jsonb
        );
      `,
      [
        sessionId,
        SECRETARY_MALI_USER_ID,
        SECRETARY_MALI_CHANNEL,
        question,
        finalAnswer,
        tenant.tenant_id,
        JSON.stringify(messageMetadata),
      ],
    );

    await client.query(
      `
        UPDATE sessions
        SET
          updated_at = NOW(),
          last_activity = NOW(),
          context = jsonb_build_object(
            'knowledgeBaseId',
            $2::bigint,
            'lastQuestion',
            $3::text,
            'lastIntent',
            $4::text,
            'lastRequiresApproval',
            $5::boolean
          )
        WHERE session_id = $1::uuid;
      `,
      [
        sessionId,
        knowledgeBaseId,
        question,
        secretaryCompletion.intent,
        secretaryCompletion.requiresApproval,
      ],
    );

    await client.query("COMMIT");
    transactionActive = false;

    return NextResponse.json({
      sessionId,
      question,
      answer: finalAnswer,
      quickReplies: finalQuickReplies,
      tenant: {
        id: Number(tenant.id),
        tenantId: tenant.tenant_id,
        tenantName: tenant.tenant_name,
      },
      knowledgeBaseId,
      topK,
      historyCount: history.length,
      resultCount: searchResult.resultCount,
      // Raw document chunks/scores are internal Knowledge Base detail --
      // same redaction rationale as marketingManagerAnalysis/generation
      // below, not just hidden from render (see SecretaryMaliChat's
      // hideTechnicalDetails).
      citations: isOwnerSession ? [] : finalCitations,
      secretary: finalSecretary,
      taskCreated,
      marketingManagerAnalysis: isOwnerSession
        ? null
        : marketingManagerAnalysis,
      // Marketing Workflow generation is now always backgrounded (see
      // after() above) -- this turn's response never has a Workflow
      // status/error to report yet.
      marketingWorkflow: null,
      marketingWorkflowError: null,
      generation: isOwnerSession
        ? {
            model: null,
            promptTokens: null,
            completionTokens: null,
            totalTokens: null,
          }
        : {
            model: completion.model,
            promptTokens: completion.usage.promptTokens,
            completionTokens:
              completion.usage.completionTokens,
            totalTokens: completion.usage.totalTokens,
          },
      processingTimeMs: isOwnerSession ? 0 : processingTimeMs,
    });
  } catch (error) {
    if (transactionActive) {
      await client
        .query("ROLLBACK")
        .catch(() => undefined);
    }

    console.error(
      "Secretary Mali Chat API error:",
      error,
    );

    return NextResponse.json(
      {
        error: "Secretary Mali Chat failed",
        message:
          error instanceof Error
            ? error.message
            : "Unknown Secretary Mali error",
        processingTimeMs: Date.now() - startedAt,
      },
      {
        status: 500,
      },
    );
  } finally {
    client.release();
  }
}
