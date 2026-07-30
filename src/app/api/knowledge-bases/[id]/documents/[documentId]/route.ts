import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";

import { chunkText } from "@/lib/chunk";
import { db } from "@/lib/db";
import { embeddingToVectorSql, generateEmbeddings } from "@/lib/openai";
import { assertTenantAccessible, TenantScopeError } from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CHUNK_CHARACTERS = 1200;
const CHUNK_OVERLAP_CHARACTERS = 200;
const CHUNK_INSERT_BATCH_SIZE = 100;

type RouteContext = {
  params: Promise<{ id: string; documentId: string }>;
};

type DocumentRow = {
  id: string;
  tenant_id: string;
  knowledge_base_id: string;
  raw_content: string;
};

type UpdateDocumentBody = {
  title?: unknown;
  content?: unknown;
};

function parsePositiveInteger(value: string): number | null {
  const normalized = value.trim();

  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

async function loadDocument(
  knowledgeBaseId: number,
  documentId: number,
): Promise<DocumentRow | null> {
  const result = await db.query<DocumentRow>(
    `
      SELECT id, tenant_id, knowledge_base_id, raw_content
      FROM knowledge_documents
      WHERE id = $1 AND knowledge_base_id = $2 AND status = 'active'
      LIMIT 1;
    `,
    [documentId, knowledgeBaseId],
  );

  return result.rows[0] ?? null;
}

async function reembedDocument(
  client: PoolClient,
  input: {
    tenantId: string;
    knowledgeBaseId: number;
    documentId: number;
    content: string;
  },
): Promise<void> {
  await client.query(
    `DELETE FROM knowledge_chunks WHERE document_id = $1;`,
    [input.documentId],
  );

  const chunks = chunkText(input.content, {
    maxCharacters: MAX_CHUNK_CHARACTERS,
    overlapCharacters: CHUNK_OVERLAP_CHARACTERS,
  });

  if (chunks.length === 0) {
    return;
  }

  const embeddings = await generateEmbeddings(chunks.map((chunk) => chunk.text));

  if (chunks.length !== embeddings.length) {
    throw new Error(
      `Chunk and embedding count mismatch: ${chunks.length} chunks, ${embeddings.length} embeddings`,
    );
  }

  for (
    let batchStart = 0;
    batchStart < chunks.length;
    batchStart += CHUNK_INSERT_BATCH_SIZE
  ) {
    const chunkBatch = chunks.slice(
      batchStart,
      batchStart + CHUNK_INSERT_BATCH_SIZE,
    );
    const embeddingBatch = embeddings.slice(
      batchStart,
      batchStart + CHUNK_INSERT_BATCH_SIZE,
    );

    const queryValues: unknown[] = [];

    const queryRows = chunkBatch.map((chunk, batchIndex) => {
      const embedding = embeddingBatch[batchIndex];

      if (!embedding) {
        throw new Error(`Missing embedding for chunk index ${batchIndex}`);
      }

      const parameterOffset = batchIndex * 9;

      queryValues.push(
        input.tenantId,
        input.knowledgeBaseId,
        input.documentId,
        chunk.chunkIndex,
        chunk.text,
        chunk.tokenEstimate,
        JSON.stringify({
          source_type: "text",
          start_char: chunk.startChar,
          end_char: chunk.endChar,
          character_count: chunk.characterCount,
          paragraph_count: chunk.paragraphCount,
        }),
        embeddingToVectorSql(embedding.embedding),
        embedding.model,
      );

      return `
        (
          $${parameterOffset + 1}, $${parameterOffset + 2}, $${parameterOffset + 3},
          $${parameterOffset + 4}, $${parameterOffset + 5}, $${parameterOffset + 6},
          'active', $${parameterOffset + 7}::jsonb, $${parameterOffset + 8}::vector,
          $${parameterOffset + 9}, NOW(), NOW(), NOW()
        )
      `;
    });

    await client.query(
      `
        INSERT INTO knowledge_chunks (
          tenant_id, knowledge_base_id, document_id, chunk_index, chunk_text,
          token_estimate, status, metadata, embedding, embedding_model,
          embedding_created_at, created_at, updated_at
        )
        VALUES ${queryRows.join(",")};
      `,
      queryValues,
    );
  }
}

async function resolveAndAuthorize(
  id: string,
  documentIdParam: string,
): Promise<
  | { ok: true; knowledgeBaseId: number; document: DocumentRow }
  | { ok: false; response: NextResponse }
> {
  const knowledgeBaseId = parsePositiveInteger(id);
  const documentId = parsePositiveInteger(documentIdParam);

  if (knowledgeBaseId === null || documentId === null) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Invalid ID" },
        { status: 400 },
      ),
    };
  }

  const document = await loadDocument(knowledgeBaseId, documentId);

  if (!document) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "ไม่พบเอกสาร" },
        { status: 404 },
      ),
    };
  }

  try {
    await assertTenantAccessible(Number(document.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        ),
      };
    }
    throw scopeError;
  }

  return { ok: true, knowledgeBaseId, document };
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { id, documentId } = await context.params;
  const resolved = await resolveAndAuthorize(id, documentId);

  if (!resolved.ok) {
    return resolved.response;
  }

  return NextResponse.json({
    document: {
      id: Number(resolved.document.id),
      content: resolved.document.raw_content,
    },
  });
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id, documentId } = await context.params;
  const resolved = await resolveAndAuthorize(id, documentId);

  if (!resolved.ok) {
    return resolved.response;
  }

  let body: UpdateDocumentBody;

  try {
    body = (await request.json()) as UpdateDocumentBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", message: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const title = typeof body.title === "string" ? body.title.trim() : undefined;
  const content =
    typeof body.content === "string" ? body.content.trim() : undefined;

  if (title === undefined && content === undefined) {
    return NextResponse.json(
      { error: "Validation error", message: "ไม่มีข้อมูลให้แก้ไข" },
      { status: 400 },
    );
  }

  if (title !== undefined && title === "") {
    return NextResponse.json(
      { error: "Validation error", message: "หัวข้อเอกสารต้องไม่ว่าง" },
      { status: 400 },
    );
  }

  if (content !== undefined && content === "") {
    return NextResponse.json(
      { error: "Validation error", message: "เนื้อหาเอกสารต้องไม่ว่าง" },
      { status: 400 },
    );
  }

  const client = await db.connect();
  let transactionActive = false;

  try {
    await client.query("BEGIN");
    transactionActive = true;

    if (title !== undefined) {
      await client.query(
        `UPDATE knowledge_documents SET document_title = $1, updated_at = NOW() WHERE id = $2;`,
        [title, resolved.document.id],
      );
    }

    if (content !== undefined && content !== resolved.document.raw_content) {
      await client.query(
        `UPDATE knowledge_documents SET raw_content = $1, updated_at = NOW() WHERE id = $2;`,
        [content, resolved.document.id],
      );

      await reembedDocument(client, {
        tenantId: resolved.document.tenant_id,
        knowledgeBaseId: resolved.knowledgeBaseId,
        documentId: Number(resolved.document.id),
        content,
      });
    }

    await client.query("COMMIT");
    transactionActive = false;

    return NextResponse.json({ message: "แก้ไขเอกสารสำเร็จ" });
  } catch (error) {
    if (transactionActive) {
      await client.query("ROLLBACK").catch(() => undefined);
    }

    console.error("Update knowledge document failed:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "เกิดข้อผิดพลาดระหว่างแก้ไขเอกสาร",
      },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const { id, documentId } = await context.params;
  const resolved = await resolveAndAuthorize(id, documentId);

  if (!resolved.ok) {
    return resolved.response;
  }

  // Soft delete -- every read path already filters status = 'active', and
  // semantic-search.ts joins on kd.status = 'active' too, so this alone
  // removes the document (and its chunks) from every view/search without
  // destroying the embeddings, matching the archived status this table
  // already supports.
  await db.query(
    `UPDATE knowledge_documents SET status = 'archived', updated_at = NOW() WHERE id = $1;`,
    [resolved.document.id],
  );

  return NextResponse.json({ message: "ลบเอกสารสำเร็จ" });
}
