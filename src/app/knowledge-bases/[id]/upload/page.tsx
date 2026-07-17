import Link from "next/link";
import { notFound } from "next/navigation";

import MainLayout from "@/components/layout/MainLayout";
import UploadDocumentForm from "@/components/knowledge/UploadDocumentForm";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{
    id: string;
  }>;
};

type KnowledgeBase = {
  id: number;
  kb_name: string;
  kb_description: string | null;
  status: "active" | "inactive" | "archived";
};

async function getKnowledgeBase(
  knowledgeBaseId: number,
): Promise<KnowledgeBase | null> {
  const result = await db.query<KnowledgeBase>(
    `
      SELECT
        id,
        kb_name,
        kb_description,
        status
      FROM knowledge_bases
      WHERE id = $1
      LIMIT 1;
    `,
    [knowledgeBaseId],
  );

  return result.rows[0] ?? null;
}

export default async function UploadDocumentPage({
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

  const knowledgeBase = await getKnowledgeBase(knowledgeBaseId);

  if (!knowledgeBase) {
    notFound();
  }

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-4xl">
          <Link
            href={`/knowledge-bases/${knowledgeBase.id}`}
            className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
          >
            ← Back to {knowledgeBase.kb_name}
          </Link>

          <div className="mt-5">
            <p className="text-sm font-bold uppercase tracking-wider text-emerald-700">
              Company Brain
            </p>

            <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-950">
              Upload Document
            </h1>

            <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
              เพิ่มข้อมูลเข้าสู่ {knowledgeBase.kb_name}
              ระบบจะอ่านเนื้อหาจากไฟล์และบันทึกเป็น Raw Content
              เพื่อเตรียมสร้าง Chunk และ Embedding ในขั้นตอนถัดไป
            </p>
          </div>

          <div className="mt-8">
            <UploadDocumentForm
              knowledgeBaseId={knowledgeBase.id}
              knowledgeBaseName={knowledgeBase.kb_name}
            />
          </div>
        </div>
      </div>
    </MainLayout>
  );
}