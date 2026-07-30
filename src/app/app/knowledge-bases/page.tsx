import AdminPreviewNotice from "@/components/layout/AdminPreviewNotice";
import KnowledgeBaseManager from "@/components/knowledge-base/KnowledgeBaseManager";
import { db } from "@/lib/db";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

type DocumentRow = {
  id: string;
  document_title: string;
  document_source: string | null;
  document_type: string;
  status: string;
  internal_only: boolean;
  created_at: string;
  updated_at: string;
  chunk_count: number;
};

export default async function OwnerKnowledgeBasesPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    return <AdminPreviewNotice />;
  }

  const kbResult = await db.query<{
    id: string;
    kb_name: string;
    kb_description: string | null;
  }>(
    `SELECT id, kb_name, kb_description FROM knowledge_bases
     WHERE tenant_id = $1 AND status = 'active'
     ORDER BY created_at ASC LIMIT 1;`,
    [user.tenantId],
  );

  const knowledgeBase = kbResult.rows[0] ?? null;

  if (!knowledgeBase) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-16 text-center">
        <h1 className="text-xl font-bold text-owner-ink">Knowledge Base</h1>
        <p className="mt-3 text-sm leading-6 text-owner-ink-2">
          ยังไม่มี Knowledge Base สำหรับร้านของคุณ กรุณาติดต่อทีมงานค่ะ
        </p>
      </div>
    );
  }

  const documentsResult = await db.query<DocumentRow>(
    `
      SELECT
        d.id, d.document_title, d.document_source, d.document_type,
        d.status, d.internal_only, d.created_at, d.updated_at,
        COUNT(c.id)::int AS chunk_count
      FROM knowledge_documents d
      LEFT JOIN knowledge_chunks c ON c.document_id = d.id
      WHERE d.knowledge_base_id = $1 AND d.tenant_id = $2 AND d.status = 'active'
        AND d.internal_only = false
      GROUP BY d.id
      ORDER BY d.created_at DESC;
    `,
    [knowledgeBase.id, user.tenantId],
  );

  return (
    <div className="px-7 py-6">
      <KnowledgeBaseManager
        knowledgeBaseId={Number(knowledgeBase.id)}
        knowledgeBaseName={knowledgeBase.kb_name}
        initialDocuments={documentsResult.rows.map((row) => ({
          id: Number(row.id),
          title: row.document_title,
          source: row.document_source,
          type: row.document_type,
          internalOnly: row.internal_only,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          chunkCount: row.chunk_count,
        }))}
      />
    </div>
  );
}
