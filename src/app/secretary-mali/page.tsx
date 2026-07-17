import MainLayout from "@/components/layout/MainLayout";
import SecretaryMaliChat from "@/components/secretary-mali/SecretaryMaliChat";
import PageHeader from "@/components/ui/PageHeader";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type KnowledgeBaseDatabaseRow = {
  id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_text_id: string;
  kb_name: string;
  kb_description: string | null;
  document_count: number | string;
  chunk_count: number | string;
};

export type SecretaryKnowledgeBase = {
  id: number;
  tenantId: number;
  tenantTextId: string;
  tenantName: string;
  name: string;
  description: string | null;
  documentCount: number;
  chunkCount: number;
};

function parseNumber(
  value: number | string,
): number {
  const parsed =
    typeof value === "number"
      ? value
      : Number.parseInt(value, 10);

  return Number.isFinite(parsed) ? parsed : 0;
}

async function getKnowledgeBases(): Promise<
  SecretaryKnowledgeBase[]
> {
  const result =
    await db.query<KnowledgeBaseDatabaseRow>(`
      SELECT
        kb.id,
        kb.tenant_id,
        t.tenant_name,
        t.tenant_id AS tenant_text_id,
        kb.kb_name,
        kb.kb_description,
        COUNT(DISTINCT d.id)::int
          AS document_count,
        COUNT(DISTINCT c.id)::int
          AS chunk_count
      FROM knowledge_bases kb
      JOIN tenants t
        ON t.id = kb.tenant_id
      LEFT JOIN knowledge_documents d
        ON d.knowledge_base_id = kb.id
        AND d.tenant_id = kb.tenant_id
      LEFT JOIN knowledge_chunks c
        ON c.document_id = d.id
        AND c.knowledge_base_id = kb.id
        AND c.tenant_id = kb.tenant_id
      WHERE kb.status = 'active'
        AND t.status = 'active'
      GROUP BY
        kb.id,
        kb.tenant_id,
        t.tenant_name,
        t.tenant_id,
        kb.kb_name,
        kb.kb_description,
        kb.created_at
      ORDER BY kb.created_at DESC;
    `);

  return result.rows.map((row) => ({
    id: parseNumber(row.id),
    tenantId: parseNumber(row.tenant_id),
    tenantTextId: row.tenant_text_id,
    tenantName: row.tenant_name,
    name: row.kb_name,
    description: row.kb_description,
    documentCount: parseNumber(
      row.document_count,
    ),
    chunkCount: parseNumber(
      row.chunk_count,
    ),
  }));
}

export default async function SecretaryMaliPage() {
  const knowledgeBases =
    await getKnowledgeBases();

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <PageHeader
            eyebrow="Chief of Staff"
            title="มะลิ"
            description="ช่องทางหลักสำหรับ Owner เพื่อพูดคุย สั่งงาน และรับข้อมูลจาก Company Brain"
          />

          <div className="mt-6">
            <SecretaryMaliChat
              knowledgeBases={knowledgeBases}
            />
          </div>
        </div>
      </div>
    </MainLayout>
  );
}