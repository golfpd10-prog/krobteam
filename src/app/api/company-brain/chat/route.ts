import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";

import { db } from "@/lib/db";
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
const COMPANY_BRAIN_USER_ID = "company-brain-owner";
const COMPANY_BRAIN_CHANNEL = "web_admin";
const DEFAULT_MODEL = "gpt-4.1-mini";

type CompanyBrainRequestBody = {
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
        messages.push(
          `Company Brain: ${row.ai_message}`,
        );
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
          COMPANY_BRAIN_USER_ID,
          COMPANY_BRAIN_CHANNEL,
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
      COMPANY_BRAIN_USER_ID,
      COMPANY_BRAIN_CHANNEL,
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

  try {
    let body: CompanyBrainRequestBody;

    try {
      body =
        (await request.json()) as CompanyBrainRequestBody;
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

    const tenantId =
      parsePositiveInteger(body.tenantId);

    if (tenantId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message:
            "tenantId must be a positive integer",
        },
        {
          status: 400,
        },
      );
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
    });

    const citations = createCitations(
      searchResult.results,
    );

    const conversationHistory =
      buildConversationHistory(history);

    const knowledgeContext =
      buildKnowledgeContext(searchResult.results);

    const model =
      process.env.OPENAI_CHAT_MODEL?.trim() ||
      DEFAULT_MODEL;

    const completion =
      await routeChatCompletion({
        tenantId,
        departmentKey: "company_brain",
        employeeKey: "company_brain",
        model,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content: [
              "คุณคือ Company Brain v1 ของ Goblin AI",
              "ทำหน้าที่เป็นสมองกลางสำหรับตอบคำถามจากฐานความรู้ของบริษัท",
              "ใช้ Retrieved Knowledge เป็นแหล่งข้อเท็จจริงหลักเท่านั้น",
              "ใช้ Conversation History เพื่อเข้าใจคำถามต่อเนื่องและคำสรรพนาม",
              "ห้ามแต่งข้อมูล ห้ามคาดเดา และห้ามใช้ข้อเท็จจริงภายนอก Retrieved Knowledge",
              "หากข้อมูลไม่เพียงพอ ให้แจ้งอย่างตรงไปตรงมา",
              "ตอบเป็นภาษาเดียวกับคำถามล่าสุด",
              "อ้างอิง Retrieved Knowledge ด้วยรูปแบบ [1], [2], [3]",
              "หมายเลข Citation ต้องตรงกับหมายเลข Retrieved Knowledge",
              "ตอบให้กระชับ ชัดเจน และนำไปใช้งานได้",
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

    const answer = completion.content?.trim();

    if (!answer) {
      throw new Error(
        "OpenAI did not return an answer",
      );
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
          tenant_id
        )
        VALUES (
          $1::uuid,
          $2,
          $3,
          $4,
          $5,
          NOW(),
          $6
        );
      `,
      [
        sessionId,
        COMPANY_BRAIN_USER_ID,
        COMPANY_BRAIN_CHANNEL,
        question,
        answer,
        tenant.tenant_id,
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
            $3::text
          )
        WHERE session_id = $1::uuid;
      `,
      [sessionId, knowledgeBaseId, question],
    );

    await client.query("COMMIT");

    return NextResponse.json({
      sessionId,
      question,
      answer,
      tenant: {
        id: Number(tenant.id),
        tenantId: tenant.tenant_id,
        tenantName: tenant.tenant_name,
      },
      knowledgeBaseId,
      topK,
      historyCount: history.length,
      resultCount: searchResult.resultCount,
      citations,
      generation: {
        model: completion.model,
        promptTokens: completion.usage.promptTokens,
        completionTokens:
          completion.usage.completionTokens,
        totalTokens: completion.usage.totalTokens,
      },
      processingTimeMs: Date.now() - startedAt,
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);

    console.error(
      "Company Brain Chat API error:",
      error,
    );

    return NextResponse.json(
      {
        error: "Company Brain Chat failed",
        message:
          error instanceof Error
            ? error.message
            : "Unknown Company Brain error",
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
