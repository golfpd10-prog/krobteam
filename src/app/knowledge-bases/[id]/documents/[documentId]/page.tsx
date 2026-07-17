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

type DocumentQueryRow = {
  document_data: JsonRecord;
};

type KnowledgeBaseQueryRow = {
  knowledge_base_data: JsonRecord;
};

type ChunkStatisticsQueryRow = {
  total_chunks: string;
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

function getRawContent(data: JsonRecord): string {
  const possibleKeys = [
    "raw_content",
    "content",
    "document_content",
    "extracted_content",
    "extracted_text",
    "text_content",
    "body",
  ];

  for (const key of possibleKeys) {
    const value = data[key];

    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }

  return "ยังไม่มี Raw Content สำหรับเอกสารนี้";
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

function getStatusClasses(status: string): string {
  switch (status.toLowerCase()) {
    case "active":
    case "completed":
    case "ready":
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

export default async function KnowledgeDocumentDetailPage({
  params,
}: PageProps) {
  const { id, documentId } = await params;

  const knowledgeBaseResult = await db.query<KnowledgeBaseQueryRow>(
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

  const chunkStatisticsResult = await db.query<ChunkStatisticsQueryRow>(
    `
      SELECT
        COUNT(*)::text AS total_chunks
      FROM knowledge_chunks
      WHERE document_id::text = $1;
    `,
    [documentId]
  );

  const knowledgeBase =
    knowledgeBaseResult.rows[0].knowledge_base_data;

  const document = documentResult.rows[0].document_data;

  const totalChunks = Number(
    chunkStatisticsResult.rows[0]?.total_chunks ?? 0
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

  const documentSource = getStringValue(
    document,
    ["document_source", "source", "source_type"],
    "Unknown"
  );

  const documentType = getStringValue(
    document,
    ["document_type", "type", "file_type", "mime_type"],
    "Unknown"
  );

  const status = getStringValue(
    document,
    ["status", "document_status"],
    "unknown"
  );

  const rawContent = getRawContent(document);
  const metadata = getMetadata(document);

  const createdAt =
    document.created_at ??
    document.uploaded_at ??
    document.createdAt;

  const updatedAt =
    document.updated_at ??
    document.processed_at ??
    document.updatedAt;

  const characterCount =
    rawContent === "ยังไม่มี Raw Content สำหรับเอกสารนี้"
      ? 0
      : rawContent.length;

  const wordCount =
    rawContent === "ยังไม่มี Raw Content สำหรับเอกสารนี้"
      ? 0
      : rawContent
          .trim()
          .split(/\s+/)
          .filter(Boolean).length;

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

              <span className="font-medium text-slate-900">
                {documentName}
              </span>
            </div>

            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
                    {documentName}
                  </h1>

                  <span
                    className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold capitalize ${getStatusClasses(
                      status
                    )}`}
                  >
                    {status}
                  </span>
                </div>

                <p className="max-w-3xl text-sm leading-6 text-slate-600">
                  รายละเอียด เนื้อหาต้นฉบับ Metadata และสถิติ Chunk
                  ของเอกสารใน Knowledge Base
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <Link
                  href={`/knowledge-bases/${id}/documents/${documentId}/chunks`}
                  className="inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-slate-400 hover:bg-slate-50"
                >
                  View Chunks
                </Link>

                <button
                  type="button"
                  disabled
                  title="จะเปิดใช้งานเมื่อเชื่อม Workflow Reprocess กับ n8n"
                  className="inline-flex h-10 cursor-not-allowed items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 px-4 text-sm font-semibold text-indigo-400"
                >
                  Reprocess
                </button>

                <button
                  type="button"
                  disabled
                  title="จะเปิดใช้งานหลังสร้าง Delete Action"
                  className="inline-flex h-10 cursor-not-allowed items-center justify-center rounded-lg border border-red-200 bg-red-50 px-4 text-sm font-semibold text-red-400"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>

          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">
                Total Chunks
              </p>

              <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {totalChunks.toLocaleString("en-US")}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">
                Characters
              </p>

              <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {characterCount.toLocaleString("en-US")}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">
                Estimated Words
              </p>

              <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {wordCount.toLocaleString("en-US")}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-sm font-medium text-slate-500">
                Document Type
              </p>

              <p className="mt-2 truncate text-xl font-bold tracking-tight text-slate-950">
                {documentType}
              </p>
            </div>
          </div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
            <div className="space-y-6">
              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-200 px-5 py-4 sm:px-6">
                  <h2 className="text-base font-semibold text-slate-950">
                    Raw Content
                  </h2>

                  <p className="mt-1 text-sm text-slate-500">
                    เนื้อหาต้นฉบับหรือข้อความที่ Extract
                    ออกจากเอกสาร
                  </p>
                </div>

                <div className="p-5 sm:p-6">
                  <pre className="max-h-[680px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-950 p-5 font-mono text-sm leading-7 text-slate-100">
                    {rawContent}
                  </pre>
                </div>
              </section>

              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div>
                    <h2 className="text-base font-semibold text-slate-950">
                      Chunk Statistics
                    </h2>

                    <p className="mt-1 text-sm text-slate-500">
                      ภาพรวมข้อมูลที่ถูกแบ่งเป็น Chunk
                      สำหรับขั้นตอน Embedding และ Retrieval
                    </p>
                  </div>

                  <Link
                    href={`/knowledge-bases/${id}/documents/${documentId}/chunks`}
                    className="text-sm font-semibold text-indigo-600 transition hover:text-indigo-700"
                  >
                    Open Chunk List →
                  </Link>
                </div>

                <div className="grid gap-4 p-5 sm:grid-cols-3 sm:p-6">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Total Chunks
                    </p>

                    <p className="mt-2 text-2xl font-bold text-slate-950">
                      {totalChunks.toLocaleString("en-US")}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Processing State
                    </p>

                    <p className="mt-2 text-lg font-bold capitalize text-slate-950">
                      {status}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Chunk Page
                    </p>

                    <p className="mt-2 text-lg font-bold text-slate-950">
                      Ready
                    </p>
                  </div>
                </div>
              </section>
            </div>

            <div className="space-y-6">
              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-200 px-5 py-4">
                  <h2 className="text-base font-semibold text-slate-950">
                    Document Detail
                  </h2>
                </div>

                <dl className="divide-y divide-slate-100">
                  <div className="px-5 py-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Document ID
                    </dt>

                    <dd className="mt-1 break-all text-sm font-medium text-slate-900">
                      {documentId}
                    </dd>
                  </div>

                  <div className="px-5 py-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Knowledge Base
                    </dt>

                    <dd className="mt-1 text-sm font-medium text-slate-900">
                      {knowledgeBaseName}
                    </dd>
                  </div>

                  <div className="px-5 py-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Source
                    </dt>

                    <dd className="mt-1 text-sm font-medium text-slate-900">
                      {documentSource}
                    </dd>
                  </div>

                  <div className="px-5 py-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Type
                    </dt>

                    <dd className="mt-1 text-sm font-medium text-slate-900">
                      {documentType}
                    </dd>
                  </div>

                  <div className="px-5 py-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Status
                    </dt>

                    <dd className="mt-2">
                      <span
                        className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold capitalize ${getStatusClasses(
                          status
                        )}`}
                      >
                        {status}
                      </span>
                    </dd>
                  </div>

                  <div className="px-5 py-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Created
                    </dt>

                    <dd className="mt-1 text-sm font-medium text-slate-900">
                      {formatDate(createdAt)}
                    </dd>
                  </div>

                  <div className="px-5 py-4">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Last Updated
                    </dt>

                    <dd className="mt-1 text-sm font-medium text-slate-900">
                      {formatDate(updatedAt)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-200 px-5 py-4">
                  <h2 className="text-base font-semibold text-slate-950">
                    Metadata
                  </h2>

                  <p className="mt-1 text-sm text-slate-500">
                    ข้อมูลเพิ่มเติมของเอกสาร
                  </p>
                </div>

                {Object.keys(metadata).length > 0 ? (
                  <dl className="divide-y divide-slate-100">
                    {Object.entries(metadata).map(([key, value]) => (
                      <div key={key} className="px-5 py-4">
                        <dt className="break-words text-xs font-semibold uppercase tracking-wide text-slate-500">
                          {key.replaceAll("_", " ")}
                        </dt>

                        <dd className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-900">
                          {formatMetadataValue(value)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <div className="px-5 py-8 text-center">
                    <p className="text-sm text-slate-500">
                      ยังไม่มี Metadata
                    </p>
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      </div>
    </MainLayout>
  );
}