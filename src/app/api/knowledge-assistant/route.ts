import { NextRequest, NextResponse } from "next/server";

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
const MAX_CONTEXT_CHARACTERS = 30000;

type KnowledgeAssistantRequestBody = {
  question?: unknown;
  tenantId?: unknown;
  knowledgeBaseId?: unknown;
  topK?: unknown;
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

function buildContext(
  results: SemanticSearchResult[],
): string {
  let totalCharacters = 0;
  const contextBlocks: string[] = [];

  for (const result of results) {
    const contextBlock = [
      `[${result.rank}]`,
      `Document: ${result.documentTitle}`,
      `Document ID: ${result.documentId}`,
      `Chunk ID: ${result.chunkId}`,
      `Chunk Index: ${result.chunkIndex}`,
      result.documentSource
        ? `Source: ${result.documentSource}`
        : "Source: Unknown",
      `Content:`,
      result.chunkText,
    ].join("\n");

    if (
      totalCharacters + contextBlock.length >
      MAX_CONTEXT_CHARACTERS
    ) {
      break;
    }

    contextBlocks.push(contextBlock);
    totalCharacters += contextBlock.length;
  }

  return contextBlocks.join("\n\n---\n\n");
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

export async function POST(request: NextRequest) {
  const startedAt = Date.now();

  try {
    let body: KnowledgeAssistantRequestBody;

    try {
      body =
        (await request.json()) as KnowledgeAssistantRequestBody;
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

    const searchResult = await semanticSearch({
      query: question,
      tenantId,
      knowledgeBaseId,
      topK,
    });

    const citations = createCitations(
      searchResult.results,
    );

    if (searchResult.results.length === 0) {
      return NextResponse.json({
        question,
        answer:
          "ไม่พบข้อมูลที่เกี่ยวข้องใน Knowledge Base นี้ จึงยังไม่สามารถตอบคำถามได้อย่างน่าเชื่อถือ",
        tenantId,
        knowledgeBaseId,
        topK,
        resultCount: 0,
        citations: [],
        retrieval: searchResult,
        generation: {
          model: null,
          promptTokens: null,
          completionTokens: null,
          totalTokens: null,
        },
        processingTimeMs: Date.now() - startedAt,
      });
    }

    const context = buildContext(
      searchResult.results,
    );

    const model =
      process.env.OPENAI_CHAT_MODEL?.trim() ||
      "gpt-4.1-mini";

    const completion =
      await routeChatCompletion({
        tenantId,
        departmentKey: "knowledge_assistant",
        employeeKey: "knowledge_assistant",
        model,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content: [
              "คุณคือ AI Knowledge Assistant ของ Goblin AI",
              "ตอบคำถามโดยใช้ข้อมูลใน Retrieved Context เท่านั้น",
              "ห้ามแต่งข้อมูล ห้ามคาดเดา และห้ามใช้ความรู้ภายนอก Context",
              "หาก Context ไม่มีข้อมูลเพียงพอ ให้ตอบตรง ๆ ว่าไม่พบข้อมูลเพียงพอ",
              "ตอบเป็นภาษาเดียวกับคำถามของผู้ใช้",
              "อ้างอิงแหล่งข้อมูลภายในคำตอบด้วยรูปแบบ [1], [2], [3]",
              "ใช้หมายเลขอ้างอิงให้ตรงกับหมายเลข Context",
              "ตอบให้กระชับ ชัดเจน และเน้นข้อเท็จจริง",
            ].join("\n"),
          },
          {
            role: "user",
            content: [
              "Retrieved Context:",
              context,
              "",
              "Question:",
              question,
              "",
              "สร้างคำตอบจาก Context ด้านบนเท่านั้น พร้อม Citation เช่น [1]",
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

    return NextResponse.json({
      question,
      answer,
      tenantId,
      knowledgeBaseId,
      topK,
      resultCount: searchResult.resultCount,
      citations,
      retrieval: searchResult,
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
    console.error(
      "Knowledge Assistant API error:",
      error,
    );

    const message =
      error instanceof Error
        ? error.message
        : "Unknown Knowledge Assistant error";

    return NextResponse.json(
      {
        error: "Knowledge Assistant failed",
        message,
        processingTimeMs: Date.now() - startedAt,
      },
      {
        status: 500,
      },
    );
  }
}
