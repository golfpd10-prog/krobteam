import Link from "next/link";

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
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
  document_count: number;
  chunk_count: number;
};

async function getKnowledgeBases(): Promise<KnowledgeBase[]> {
  const result = await db.query<KnowledgeBase>(`
    SELECT
      kb.id,
      kb.tenant_id,
      kb.kb_name,
      kb.kb_description,
      kb.status,
      kb.created_at,
      kb.updated_at,
      COUNT(DISTINCT d.id)::int AS document_count,
      COUNT(DISTINCT c.id)::int AS chunk_count
    FROM knowledge_bases kb
    LEFT JOIN knowledge_documents d
      ON d.knowledge_base_id = kb.id
    LEFT JOIN knowledge_chunks c
      ON c.document_id = d.id
    GROUP BY
      kb.id,
      kb.tenant_id,
      kb.kb_name,
      kb.kb_description,
      kb.status,
      kb.created_at,
      kb.updated_at
    ORDER BY kb.created_at DESC;
  `);

  return result.rows;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

export default async function KnowledgeBasesPage() {
  const knowledgeBases = await getKnowledgeBases();

  const totalKnowledgeBases = knowledgeBases.length;

  const totalDocuments = knowledgeBases.reduce(
    (total, knowledgeBase) =>
      total + knowledgeBase.document_count,
    0,
  );

  const totalChunks = knowledgeBases.reduce(
    (total, knowledgeBase) =>
      total + knowledgeBase.chunk_count,
    0,
  );

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <PageHeader
            eyebrow="Knowledge Management"
            title="Knowledge Base"
            description="ข้อมูล Knowledge Base จริงจาก PostgreSQL"
          />

          <section className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatCard
              label="Total Knowledge Bases"
              value={totalKnowledgeBases}
            />

            <StatCard
              label="Total Documents"
              value={totalDocuments}
              tone="success"
            />

            <StatCard
              label="Total Chunks"
              value={totalChunks}
            />
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Knowledge Base List
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                รายการฐานความรู้ที่เชื่อมกับระบบ RAG
              </p>
            </div>

            {knowledgeBases.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-600">
                  No knowledge bases found
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Knowledge Base
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Tenant
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Documents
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
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 bg-white">
                    {knowledgeBases.map((knowledgeBase) => (
                      <tr
                        key={knowledgeBase.id}
                        className="transition-colors hover:bg-emerald-50/50"
                      >
                        <td className="px-6 py-4">
                          <Link
                            href={`/knowledge-bases/${knowledgeBase.id}`}
                            prefetch={false}
                            className="text-sm font-bold text-slate-950 transition-colors hover:text-emerald-600"
                          >
                            {knowledgeBase.kb_name}
                          </Link>

                          <p className="mt-1 max-w-md text-sm text-slate-600">
                            {knowledgeBase.kb_description || "No description"}
                          </p>
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {knowledgeBase.tenant_id}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-bold text-slate-800">
                          {knowledgeBase.document_count.toLocaleString()}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-bold text-slate-800">
                          {knowledgeBase.chunk_count.toLocaleString()}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4">
                          <StatusBadge
                            status={knowledgeBase.status}
                          />
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                          {formatDate(knowledgeBase.updated_at)}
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