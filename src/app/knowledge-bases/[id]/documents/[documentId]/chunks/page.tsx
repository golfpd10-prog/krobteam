import Link from "next/link";
import { notFound } from "next/navigation";

import MainLayout from "@/components/layout/MainLayout";
import { db } from "@/lib/db";

type PageProps = {
  params: Promise<{
    id: string;
    documentId: string;
  }>;
};

type JsonRecord = Record<string, unknown>;

type KnowledgeBaseQueryRow = {
  knowledge_base_data: JsonRecord;
};

type DocumentQueryRow = {
  document_data: JsonRecord;
};

type ChunkQueryRow = {
  chunk_data: JsonRecord;
};

function getStringValue(
  data: JsonRecord,
  possibleKeys: string[],
  fallback = "-"
): string {
  for (const key of possibleKeys) {
    const value = data[key];

    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }

    if (typeof value === "number" || typeof value === "boolean") {
      return String(value);
    }
  }

  return fallback;
}

function getNumberValue(
  data: JsonRecord,
  possibleKeys: string[],
  fallback = 0
): number {
  for (const key of possibleKeys) {
    const value = data[key];

    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }

    if (
      typeof value === "string" &&
      value.trim() !== "" &&
      !Number.isNaN(Number(value))
    ) {
      return Number(value);
    }
  }

  return fallback;
}

function getChunkContent(data: JsonRecord): string {
  const possibleKeys = [
    "chunk_content",
    "content",
    "chunk_text",
    "text",
    "page_content",
    "body",
  ];

  for (const key of possibleKeys) {
    const value = data[key];

    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }

  return "ไม่มีเนื้อหาใน Chunk นี้";
}

function getMetadata(data: JsonRecord): JsonRecord {
  const metadata = data.metadata;

  if (
    metadata &&
    typeof metadata === "object" &&
    !Array.isArray(metadata)
  ) {
    return metadata as JsonRecord;
  }

  return {};
}

function formatDate(value: unknown): string {
  if (!value) {
    return "-";
  }

  const date = new Date(String(value));

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(date);
}

function formatMetadataValue(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "-";
  }

  if (typeof value === "object") {
    return JSON.stringify(value, null, 2);
  }

  return String(value);
}

function getEmbeddingStatus(data: JsonRecord): string {
  const explicitStatus = getStringValue(
    data,
    [
      "embedding_status",
      "status",
      "processing_status",
    ],
    ""
  );

  if (explicitStatus) {
    return explicitStatus;
  }

  const embedding =
    data.embedding ??
    data.embedding_vector ??
    data.vector;

  if (embedding) {
    return "embedded";
  }

  return "pending";
}

function getStatusClasses(status: string): string {
  switch (status.toLowerCase()) {
    case "active":
    case "completed":
    case "ready":
    case "embedded":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";

    case "processing":
    case "pending":
      return "border-amber-200 bg-amber-50 text-amber-700";

    case "failed":
    case "error":
      return "border-red-200 bg-red-50 text-red-700";

    default:
      return "border-slate-200 bg-slate-50 text-slate-700";
  }
}

export default async function KnowledgeDocumentChunksPage({
  params,
}: PageProps) {
  const { id, documentId } = await params;

  const knowledgeBaseResult =
    await db.query<KnowledgeBaseQueryRow>(
      `
        SELECT
          to_jsonb(kb) AS knowledge_base_data
        FROM knowledge_bases kb
        WHERE kb.id::text = $1
        LIMIT 1;
      `,
      [id]
    );

  if (knowledgeBaseResult.rows.length === 0) {
    notFound();
  }

  const documentResult = await db.query<DocumentQueryRow>(
    `
      SELECT
        to_jsonb(kd) AS document_data
      FROM knowledge_documents kd
      WHERE kd.id::text = $1
        AND kd.knowledge_base_id::text = $2
      LIMIT 1;
    `,
    [documentId, id]
  );

  if (documentResult.rows.length === 0) {
    notFound();
  }

  const chunksResult = await db.query<ChunkQueryRow>(
    `
      SELECT
        to_jsonb(kc) AS chunk_data
      FROM knowledge_chunks kc
      WHERE kc.document_id::text = $1
      ORDER BY
        COALESCE(
          NULLIF(to_jsonb(kc)->>'chunk_index', '')::integer,
          NULLIF(to_jsonb(kc)->>'chunk_number', '')::integer,
          NULLIF(to_jsonb(kc)->>'sequence_number', '')::integer,
          0
        ) ASC,
        kc.id ASC;
    `,
    [documentId]
  );

  const knowledgeBase =
    knowledgeBaseResult.rows[0].knowledge_base_data;

  const document =
    documentResult.rows[0].document_data;

  const chunks = chunksResult.rows.map(
    (row) => row.chunk_data
  );

  const knowledgeBaseName = getStringValue(
    knowledgeBase,
    ["name", "title", "knowledge_base_name"],
    "Knowledge Base"
  );

  const documentName = getStringValue(
    document,
    [
      "document_name",
      "name",
      "title",
      "file_name",
      "filename",
    ],
    "Untitled Document"
  );

  const embeddedChunks = chunks.filter(
    (chunk) =>
      getEmbeddingStatus(chunk).toLowerCase() === "embedded"
  ).length;

  const pendingChunks = chunks.filter(
    (chunk) =>
      getEmbeddingStatus(chunk).toLowerCase() === "pending"
  ).length;

  const totalCharacters = chunks.reduce(
    (total, chunk) => total + getChunkContent(chunk).length,
    0
  );

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-50">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <div className="mb-6">
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-slate-500">
              <Link
                href="/knowledge-bases"
                className="transition hover:text-slate-900"
              >
                Knowledge Bases
              </Link>

              <span>/</span>

              <Link
                href={`/knowledge-bases/${id}`}
                className="transition hover:text-slate-900"
              >
                {knowledgeBaseName}
              </Link>

              <span>/</span>

              <Link
                href={`/knowledge-bases/${id}/documents/${documentId}`}
                className="transition hover:text-slate-900"
              >
                {documentName}
              </Link>

              <span>/</span>

              <span className="font-medium text-slate-900">
                Chunks
              </span>
            </div>

            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                  Document Chunks
                </h1>

                <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
                  รายการข้อความที่ถูกแบ่งออกจากเอกสาร{" "}
                  <span className="font-semibold text-slate-900">
                    {documentName}
                  </span>{" "}
                  เพื่อใช้ในขั้นตอน Embedding และ Retrieval
                </p>
              </div>

              <Link
                href={`/knowledge-bases/${id}/documents/${documentId}`}
                className="inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50"
              >
                Back to Document
              </Link>
            </div>
          </div>

          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">
                Total Chunks
              </p>

              <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {chunks.length.toLocaleString("en-US")}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">
                Embedded
              </p>

              <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {embeddedChunks.toLocaleString("en-US")}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">
                Pending
              </p>

              <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {pendingChunks.toLocaleString("en-US")}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">
                Total Characters
              </p>

              <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {totalCharacters.toLocaleString("en-US")}
              </p>
            </div>
          </div>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-5 py-4 sm:px-6">
              <h2 className="text-base font-semibold text-slate-950">
                Chunk List
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                แสดง Chunk ทั้งหมดตามลำดับภายในเอกสาร
              </p>
            </div>

            {chunks.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-xl">
                  #
                </div>

                <h3 className="mt-4 text-base font-semibold text-slate-950">
                  ยังไม่มี Chunk
                </h3>

                <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-500">
                  เอกสารนี้ยังไม่ได้ผ่านขั้นตอน Extract, Chunk
                  และ Embedding เมื่อเชื่อม Workflow n8n แล้ว
                  ข้อมูล Chunk จะปรากฏในหน้านี้
                </p>

                <Link
                  href={`/knowledge-bases/${id}/documents/${documentId}`}
                  className="mt-5 inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50"
                >
                  Back to Document
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {chunks.map((chunk, arrayIndex) => {
                  const chunkId = getStringValue(
                    chunk,
                    ["id", "chunk_id"],
                    String(arrayIndex + 1)
                  );

                  const chunkIndex = getNumberValue(
                    chunk,
                    [
                      "chunk_index",
                      "chunk_number",
                      "sequence_number",
                      "position",
                    ],
                    arrayIndex
                  );

                  const chunkContent =
                    getChunkContent(chunk);

                  const tokenCount = getNumberValue(
                    chunk,
                    [
                      "token_count",
                      "tokens",
                      "estimated_tokens",
                    ],
                    0
                  );

                  const embeddingStatus =
                    getEmbeddingStatus(chunk);

                  const metadata = getMetadata(chunk);

                  const createdAt =
                    chunk.created_at ??
                    chunk.createdAt;

                  return (
                    <article
                      key={`${chunkId}-${arrayIndex}`}
                      className="p-5 sm:p-6"
                    >
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                        <div className="flex min-w-0 items-start gap-4">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-950 text-sm font-bold text-white">
                            {chunkIndex}
                          </div>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-semibold text-slate-950">
                                Chunk {chunkIndex}
                              </h3>

                              <span
                                className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold capitalize ${getStatusClasses(
                                  embeddingStatus
                                )}`}
                              >
                                {embeddingStatus}
                              </span>
                            </div>

                            <p className="mt-1 break-all text-xs text-slate-400">
                              ID: {chunkId}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2 text-xs text-slate-500">
                          <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                            {chunkContent.length.toLocaleString(
                              "en-US"
                            )}{" "}
                            characters
                          </span>

                          <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                            {tokenCount.toLocaleString("en-US")}{" "}
                            tokens
                          </span>

                          <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                            {formatDate(createdAt)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4">
                        <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-7 text-slate-700">
                          {chunkContent}
                        </pre>
                      </div>

                      {Object.keys(metadata).length > 0 && (
                        <details className="mt-4 rounded-lg border border-slate-200 bg-white">
                          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-700">
                            View Metadata
                          </summary>

                          <dl className="border-t border-slate-200">
                            {Object.entries(metadata).map(
                              ([key, value]) => (
                                <div
                                  key={key}
                                  className="grid gap-2 border-b border-slate-100 px-4 py-3 last:border-b-0 sm:grid-cols-[180px_minmax(0,1fr)]"
                                >
                                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                                    {key.replaceAll("_", " ")}
                                  </dt>

                                  <dd className="whitespace-pre-wrap break-words text-sm text-slate-800">
                                    {formatMetadataValue(value)}
                                  </dd>
                                </div>
                              )
                            )}
                          </dl>
                        </details>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </MainLayout>
  );
}