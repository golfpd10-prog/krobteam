import { NextRequest, NextResponse } from "next/server";

import { semanticSearch } from "@/lib/semantic-search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SearchRequestBody = {
  query?: unknown;
  tenantId?: unknown;
  knowledgeBaseId?: unknown;
  topK?: unknown;
};

function parsePositiveInteger(value: unknown): number | null {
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

    if (Number.isSafeInteger(parsedValue) && parsedValue > 0) {
      return parsedValue;
    }
  }

  return null;
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();

  try {
    let body: SearchRequestBody;

    try {
      body = (await request.json()) as SearchRequestBody;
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

    const query =
      typeof body.query === "string" ? body.query.trim() : "";

    if (!query) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "query is required",
        },
        {
          status: 400,
        },
      );
    }

    if (query.length > 4000) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "query must not exceed 4000 characters",
        },
        {
          status: 400,
        },
      );
    }

    const tenantId = parsePositiveInteger(body.tenantId);

    if (tenantId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "tenantId must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    const knowledgeBaseId = parsePositiveInteger(
      body.knowledgeBaseId,
    );

    if (knowledgeBaseId === null) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "knowledgeBaseId must be a positive integer",
        },
        {
          status: 400,
        },
      );
    }

    let topK: number | undefined;

    if (
      body.topK !== undefined &&
      body.topK !== null &&
      body.topK !== ""
    ) {
      const parsedTopK = parsePositiveInteger(body.topK);

      if (parsedTopK === null) {
        return NextResponse.json(
          {
            error: "Validation error",
            message: "topK must be a positive integer",
          },
          {
            status: 400,
          },
        );
      }

      topK = Math.min(parsedTopK, 20);
    }

    const searchResult = await semanticSearch({
      query,
      tenantId,
      knowledgeBaseId,
      topK,
    });

    return NextResponse.json({
      ...searchResult,
      processingTimeMs: Date.now() - startedAt,
    });
  } catch (error) {
    console.error("Semantic search API error:", error);

    const message =
      error instanceof Error
        ? error.message
        : "Unknown semantic search error";

    return NextResponse.json(
      {
        error: "Semantic search failed",
        message,
        processingTimeMs: Date.now() - startedAt,
      },
      {
        status: 500,
      },
    );
  }
}
