import { db } from "@/lib/db";
import { routeEmbeddings } from "@/lib/provider-router";

const EMBEDDING_MODEL = "text-embedding-3-small";
const EMBEDDING_DIMENSIONS = 1536;

const VECTOR_WEIGHT = 0.7;
const TEXT_WEIGHT = 0.3;

const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 20;

type SemanticSearchDatabaseRow = {
  chunk_id: string;
  tenant_id: string;
  knowledge_base_id: string;
  document_id: string;
  chunk_index: number;
  chunk_text: string;
  token_estimate: number | null;
  metadata: Record<string, unknown> | null;
  embedding_model: string | null;
  document_title: string;
  document_source: string | null;
  document_type: string;
  vector_score: number | string;
  text_score: number | string;
  hybrid_score: number | string;
};

export type SemanticSearchInput = {
  query: string;
  tenantId: number;
  knowledgeBaseId: number;
  topK?: number;
  // Excludes documents flagged internal_only (e.g. Goblin AI's own company
  // structure/staff codenames) -- set for Owner-facing chat sessions so
  // internal documents mixed into a tenant's Knowledge Base never reach the
  // LLM's context in the first place. Admin sessions leave this unset.
  excludeInternalOnly?: boolean;
};

export type SemanticSearchResult = {
  rank: number;
  chunkId: number;
  tenantId: number;
  knowledgeBaseId: number;
  documentId: number;
  documentTitle: string;
  documentSource: string | null;
  documentType: string;
  chunkIndex: number;
  chunkText: string;
  tokenEstimate: number | null;
  metadata: Record<string, unknown>;
  embeddingModel: string | null;
  vectorScore: number;
  textScore: number;
  hybridScore: number;
};

export type SemanticSearchResponse = {
  query: string;
  tenantId: number;
  knowledgeBaseId: number;
  topK: number;
  resultCount: number;
  searchMethod: "hybrid";
  weights: {
    vector: number;
    fullText: number;
  };
  queryEmbedding: {
    model: string;
    dimensions: number;
    tokensUsed: number | null;
  };
  results: SemanticSearchResult[];
};

function normalizeTopK(topK?: number): number {
  if (!topK || !Number.isInteger(topK) || topK < 1) {
    return DEFAULT_TOP_K;
  }

  return Math.min(topK, MAX_TOP_K);
}

function normalizeScore(
  value: number | string | null,
): number {
  if (value === null) {
    return 0;
  }

  const numericValue =
    typeof value === "number"
      ? value
      : Number.parseFloat(value);

  if (!Number.isFinite(numericValue)) {
    return 0;
  }

  return Number(numericValue.toFixed(6));
}

function createVectorLiteral(
  embedding: number[],
): string {
  return `[${embedding.join(",")}]`;
}

export async function semanticSearch(
  input: SemanticSearchInput,
): Promise<SemanticSearchResponse> {
  const query = input.query.trim();
  const topK = normalizeTopK(input.topK);

  if (!query) {
    throw new Error("Search query is required");
  }

  const embeddingResponse = await routeEmbeddings({
    tenantId: input.tenantId,
    model: EMBEDDING_MODEL,
    input: [query],
  });

  const queryEmbedding =
    embeddingResponse.results[0]?.embedding;

  if (!queryEmbedding) {
    throw new Error(
      "OpenAI did not return a query embedding",
    );
  }

  if (
    queryEmbedding.length !== EMBEDDING_DIMENSIONS
  ) {
    throw new Error(
      `Unexpected embedding dimensions: expected ${EMBEDDING_DIMENSIONS}, received ${queryEmbedding.length}`,
    );
  }

  const vectorLiteral =
    createVectorLiteral(queryEmbedding);

  /*
   * ดึง candidate มากกว่า topK เพื่อให้ Vector Search
   * และ Full Text Search มีพื้นที่สำหรับรวมคะแนน
   * ก่อนเลือกผลลัพธ์สุดท้าย
   */
  const candidateLimit = Math.min(
    Math.max(topK * 5, 20),
    100,
  );

  const sql = `
    WITH search_input AS (
      SELECT
        $1::bigint AS tenant_id,
        $2::bigint AS knowledge_base_id,
        $3::text AS query_text,
        $4::vector(1536) AS query_embedding,
        plainto_tsquery(
          'simple',
          $3::text
        ) AS text_query
    ),

    vector_candidates AS (
      SELECT
        kc.id AS chunk_id

      FROM knowledge_chunks kc

      CROSS JOIN search_input si

      WHERE kc.tenant_id = si.tenant_id
        AND kc.knowledge_base_id =
          si.knowledge_base_id
        AND kc.status = 'active'
        AND kc.embedding IS NOT NULL

      ORDER BY
        kc.embedding <=> si.query_embedding

      LIMIT $5
    ),

    text_candidates AS (
      SELECT
        kc.id AS chunk_id

      FROM knowledge_chunks kc

      CROSS JOIN search_input si

      WHERE kc.tenant_id = si.tenant_id
        AND kc.knowledge_base_id =
          si.knowledge_base_id
        AND kc.status = 'active'
        AND to_tsvector(
          'simple',
          kc.chunk_text
        ) @@ si.text_query

      ORDER BY
        ts_rank_cd(
          to_tsvector(
            'simple',
            kc.chunk_text
          ),
          si.text_query
        ) DESC

      LIMIT $5
    ),

    combined_candidates AS (
      SELECT
        chunk_id
      FROM vector_candidates

      UNION

      SELECT
        chunk_id
      FROM text_candidates
    ),

    raw_scores AS (
      SELECT
        kc.id AS chunk_id,
        kc.tenant_id,
        kc.knowledge_base_id,
        kc.document_id,
        kc.chunk_index,
        kc.chunk_text,
        kc.token_estimate,
        kc.metadata,
        kc.embedding_model,
        kd.document_title,
        kd.document_source,
        kd.document_type,

        GREATEST(
          0::double precision,
          LEAST(
            1::double precision,
            1::double precision - (
              kc.embedding <=>
              si.query_embedding
            )
          )
        ) AS vector_score,

        GREATEST(
          0::double precision,
          LEAST(
            1::double precision,
            ts_rank_cd(
              to_tsvector(
                'simple',
                kc.chunk_text
              ),
              si.text_query
            )::double precision
          )
        ) AS text_score

      FROM combined_candidates cc

      JOIN knowledge_chunks kc
        ON kc.id = cc.chunk_id

      JOIN knowledge_documents kd
        ON kd.id = kc.document_id
        AND kd.tenant_id = kc.tenant_id
        AND kd.knowledge_base_id =
          kc.knowledge_base_id

      CROSS JOIN search_input si

      WHERE kc.tenant_id = si.tenant_id
        AND kc.knowledge_base_id =
          si.knowledge_base_id
        AND kc.status = 'active'
        AND kc.embedding IS NOT NULL
        AND kd.status = 'active'
        AND (
          kd.internal_only = false
          OR $9::boolean = false
        )
    ),

    hybrid_scores AS (
      SELECT
        chunk_id,
        tenant_id,
        knowledge_base_id,
        document_id,
        chunk_index,
        chunk_text,
        token_estimate,
        metadata,
        embedding_model,
        document_title,
        document_source,
        document_type,
        vector_score,
        text_score,

        (
          vector_score *
          $6::double precision
          +
          text_score *
          $7::double precision
        ) AS hybrid_score

      FROM raw_scores
    )

    SELECT
      chunk_id,
      tenant_id,
      knowledge_base_id,
      document_id,
      chunk_index,
      chunk_text,
      token_estimate,
      metadata,
      embedding_model,
      document_title,
      document_source,
      document_type,
      vector_score,
      text_score,
      hybrid_score

    FROM hybrid_scores

    ORDER BY
      hybrid_score DESC,
      vector_score DESC,
      text_score DESC,
      chunk_id ASC

    LIMIT $8;
  `;

  const databaseResult =
    await db.query<SemanticSearchDatabaseRow>(
      sql,
      [
        input.tenantId,
        input.knowledgeBaseId,
        query,
        vectorLiteral,
        candidateLimit,
        VECTOR_WEIGHT,
        TEXT_WEIGHT,
        topK,
        input.excludeInternalOnly ?? false,
      ],
    );

  const results: SemanticSearchResult[] =
    databaseResult.rows.map(
      (row, index) => ({
        rank: index + 1,
        chunkId: Number(row.chunk_id),
        tenantId: Number(row.tenant_id),
        knowledgeBaseId: Number(
          row.knowledge_base_id,
        ),
        documentId: Number(row.document_id),
        documentTitle: row.document_title,
        documentSource: row.document_source,
        documentType: row.document_type,
        chunkIndex: row.chunk_index,
        chunkText: row.chunk_text,
        tokenEstimate: row.token_estimate,
        metadata: row.metadata ?? {},
        embeddingModel: row.embedding_model,
        vectorScore: normalizeScore(
          row.vector_score,
        ),
        textScore: normalizeScore(
          row.text_score,
        ),
        hybridScore: normalizeScore(
          row.hybrid_score,
        ),
      }),
    );

  return {
    query,
    tenantId: input.tenantId,
    knowledgeBaseId: input.knowledgeBaseId,
    topK,
    resultCount: results.length,
    searchMethod: "hybrid",
    weights: {
      vector: VECTOR_WEIGHT,
      fullText: TEXT_WEIGHT,
    },
    queryEmbedding: {
      model: EMBEDDING_MODEL,
      dimensions: queryEmbedding.length,
      tokensUsed: embeddingResponse.usage.totalTokens,
    },
    results,
  };
}
