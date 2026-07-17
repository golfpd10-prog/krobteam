import KnowledgeAssistantSearch from "@/components/knowledge-assistant/KnowledgeAssistantSearch";
import MainLayout from "@/components/layout/MainLayout";
import PageHeader from "@/components/ui/PageHeader";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type KnowledgeBaseDatabaseRow = {
  id: string;
  tenant_id: string;
  kb_name: string;
  kb_description: string | null;
  document_count: number | string;
  chunk_count: number | string;
};

type KnowledgeBaseOption = {
  id: number;
  tenantId: number;
  name: string;
  description: string | null;
  documentCount: number;
  chunkCount: number;
};

function parseDatabaseNumber(
  value: number | string,
): number {
  const parsedValue =
    typeof value === "number"
      ? value
      : Number.parseInt(value, 10);

  return Number.isFinite(parsedValue)
    ? parsedValue
    : 0;
}

async function getKnowledgeBases(): Promise<
  KnowledgeBaseOption[]
> {
  const result =
    await db.query<KnowledgeBaseDatabaseRow>(`
      SELECT
        kb.id,
        kb.tenant_id,
        kb.kb_name,
        kb.kb_description,
        COUNT(DISTINCT d.id)::int AS document_count,
        COUNT(DISTINCT c.id)::int AS chunk_count
      FROM knowledge_bases kb
      LEFT JOIN knowledge_documents d
        ON d.knowledge_base_id = kb.id
        AND d.tenant_id = kb.tenant_id
      LEFT JOIN knowledge_chunks c
        ON c.document_id = d.id
        AND c.knowledge_base_id = kb.id
        AND c.tenant_id = kb.tenant_id
      WHERE kb.status = 'active'
      GROUP BY
        kb.id,
        kb.tenant_id,
        kb.kb_name,
        kb.kb_description,
        kb.created_at
      ORDER BY kb.created_at DESC;
    `);

  return result.rows.map((row) => ({
    id: parseDatabaseNumber(row.id),
    tenantId: parseDatabaseNumber(row.tenant_id),
    name: row.kb_name,
    description: row.kb_description,
    documentCount: parseDatabaseNumber(
      row.document_count,
    ),
    chunkCount: parseDatabaseNumber(
      row.chunk_count,
    ),
  }));
}

export default async function KnowledgeAssistantPage() {
  const knowledgeBases = await getKnowledgeBases();

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <PageHeader
            eyebrow="AI Knowledge Assistant"
            title="Search Company Knowledge"
            description="ค้นหาและตรวจสอบข้อมูลที่ Company Brain จะนำไปใช้ตอบคำถาม"
          />

          <div className="mt-6">
            <KnowledgeAssistantSearch
              knowledgeBases={knowledgeBases}
            />
          </div>
        </div>
      </div>
    </MainLayout>
  );
}
