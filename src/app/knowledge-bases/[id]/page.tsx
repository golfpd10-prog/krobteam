import Link from "next/link";
import { notFound } from "next/navigation";

import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import StatusBadge from "@/components/ui/StatusBadge";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type KnowledgeBase = {
  id: number;
  tenant_id: number;
  kb_name: string;
  kb_description: string | null;
  status: "active" | "inactive" | "archived";
  created_at: string;
  updated_at: string;
  document_count: number;
  active_document_count: number;
  chunk_count: number;
};

type KnowledgeDocument = {
  id: number;
  document_title: string;
  document_source: string | null;
  document_type: string;
  status: "active" | "inactive" | "archived";
  updated_at: string;
  chunk_count: number;
};

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

async function getKnowledgeBase(
  knowledgeBaseId: number,
): Promise<KnowledgeBase | null> {
  const result = await db.query<KnowledgeBase>(
    `
      SELECT
        kb.id,
        kb.tenant_id,
        kb.kb_name,
        kb.kb_description,
        kb.status,
        kb.created_at,
        kb.updated_at,
        COUNT(DISTINCT d.id)::int AS document_count,
        COUNT(
          DISTINCT CASE
            WHEN d.status = 'active' THEN d.id
          END
        )::int AS active_document_count,
        COUNT(DISTINCT c.id)::int AS chunk_count
      FROM knowledge_bases kb
      LEFT JOIN knowledge_documents d
        ON d.knowledge_base_id = kb.id
      LEFT JOIN knowledge_chunks c
        ON c.document_id = d.id
      WHERE kb.id = $1
      GROUP BY
        kb.id,
        kb.tenant_id,
        kb.kb_name,
        kb.kb_description,
        kb.status,
        kb.created_at,
        kb.updated_at
      LIMIT 1;
    `,
    [knowledgeBaseId],
  );

  return result.rows[0] ?? null;
}

async function getDocuments(
  knowledgeBaseId: number,
): Promise<KnowledgeDocument[]> {
  const result = await db.query<KnowledgeDocument>(
    `
      SELECT
        d.id,
        d.document_title,
        d.document_source,
        d.document_type,
        d.status,
        d.updated_at,
        COUNT(c.id)::int AS chunk_count
      FROM knowledge_documents d
      LEFT JOIN knowledge_chunks c
        ON c.document_id = d.id
      WHERE d.knowledge_base_id = $1
      GROUP BY
        d.id,
        d.document_title,
        d.document_source,
        d.document_type,
        d.status,
        d.updated_at
      ORDER BY d.created_at DESC;
    `,
    [knowledgeBaseId],
  );

  return result.rows;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

export default async function KnowledgeBaseDetailPage({
  params,
}: PageProps) {
  const { id } = await params;
  const knowledgeBaseId = Number(id);

  if (
    !Number.isInteger(knowledgeBaseId) ||
    knowledgeBaseId <= 0
  ) {
    notFound();
  }

  const [knowledgeBase, documents] = await Promise.all([
    getKnowledgeBase(knowledgeBaseId),
    getDocuments(knowledgeBaseId),
  ]);

  if (!knowledgeBase) {
    notFound();
  }

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <Link
            href="/knowledge-bases"
            className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
          >
            ← Back to Knowledge Bases
          </Link>

          <div className="mt-5 flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <PageHeader
              eyebrow="Knowledge Management"
              title={knowledgeBase.kb_name}
              description={
                knowledgeBase.kb_description ||
                "Knowledge Base details and documents"
              }
            />

            <div className="flex items-center gap-3">
              <StatusBadge status={knowledgeBase.status} />

              <Link
                href={`/knowledge-bases/${knowledgeBase.id}/upload`}
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
              >
                + Upload Document
              </Link>
            </div>
          </div>

          <section className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Total Documents"
              value={knowledgeBase.document_count}
            />

            <StatCard
              label="Active Documents"
              value={knowledgeBase.active_document_count}
              tone="success"
            />

            <StatCard
              label="Total Chunks"
              value={knowledgeBase.chunk_count}
            />
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Documents
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                เอกสารทั้งหมดภายใน Knowledge Base นี้
              </p>
            </div>

            {documents.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-bold text-slate-700">
                  No documents found
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Document
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Source
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Type
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Chunks
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Status
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Updated
                      </th>

                      <th className="px-6 py-3 text-right text-xs font-bold uppercase tracking-wider text-slate-700">
                        Action
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200">
                    {documents.map((document) => (
                      <tr
                        key={document.id}
                        className="hover:bg-emerald-50/50"
                      >
                        <td className="px-6 py-4">
                          <Link
                            href={`/knowledge-bases/${knowledgeBase.id}/documents/${document.id}`}
                            className="text-sm font-bold text-slate-950 hover:text-emerald-700"
                          >
                            {document.document_title}
                          </Link>
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {document.document_source || "Unknown"}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {document.document_type}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-bold text-slate-800">
                          {document.chunk_count.toLocaleString()}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4">
                          <StatusBadge status={document.status} />
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                          {formatDate(document.updated_at)}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-right">
                          <Link
                            href={`/knowledge-bases/${knowledgeBase.id}/documents/${document.id}`}
                            className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
                          >
                            View Chunks →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </MainLayout>
  );
}