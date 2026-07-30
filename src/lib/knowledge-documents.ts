import type { PoolClient } from "pg";

import { chunkText } from "@/lib/chunk";
import { embeddingToVectorSql, generateEmbeddings } from "@/lib/openai";

const MAX_CHUNK_CHARACTERS = 1200;
const CHUNK_OVERLAP_CHARACTERS = 200;
const CHUNK_INSERT_BATCH_SIZE = 100;

// Shared by the Knowledge Base management page (manual text documents) and
// the post-signup onboarding wizard (compiled answers saved as one
// document) -- both need the same chunk+embed+insert pipeline the file
// upload route uses.
export async function insertTextDocumentWithChunks(
  client: PoolClient,
  input: {
    tenantId: string;
    knowledgeBaseId: number;
    title: string;
    content: string;
  },
): Promise<{ id: string; document_title: string; created_at: string }> {
  const insertResult = await client.query<{
    id: string;
    document_title: string;
    created_at: string;
  }>(
    `
      INSERT INTO knowledge_documents (
        tenant_id, knowledge_base_id, document_title, document_source,
        document_type, raw_content, status, created_at, updated_at
      )
      VALUES ($1, $2, $3, NULL, 'text', $4, 'active', NOW(), NOW())
      RETURNING id, document_title, created_at;
    `,
    [input.tenantId, input.knowledgeBaseId, input.title, input.content],
  );

  const document = insertResult.rows[0];

  if (!document) {
    throw new Error("Document was not created");
  }

  const chunks = chunkText(input.content, {
    maxCharacters: MAX_CHUNK_CHARACTERS,
    overlapCharacters: CHUNK_OVERLAP_CHARACTERS,
  });

  if (chunks.length === 0) {
    return document;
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
        document.id,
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

  return document;
}
