import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { insertTextDocumentWithChunks } from "@/lib/knowledge-documents";
import { assertTenantAccessible, TenantScopeError } from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

type KnowledgeBaseRow = {
  id: string;
  tenant_id: string;
};

type CreateDocumentBody = {
  title?: unknown;
  content?: unknown;
};

function parsePositiveInteger(value: string): number | null {
  const normalized = value.trim();

  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  const parsed = Number(normalized);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

async function loadKnowledgeBase(
  knowledgeBaseId: number,
): Promise<KnowledgeBaseRow | null> {
  const result = await db.query<KnowledgeBaseRow>(
    `SELECT id, tenant_id FROM knowledge_bases WHERE id = $1 AND status = 'active' LIMIT 1;`,
    [knowledgeBaseId],
  );

  return result.rows[0] ?? null;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const knowledgeBaseId = parsePositiveInteger(id);

  if (knowledgeBaseId === null) {
    return NextResponse.json(
      { error: "Invalid Knowledge Base ID" },
      { status: 400 },
    );
  }

  const knowledgeBase = await loadKnowledgeBase(knowledgeBaseId);

  if (!knowledgeBase) {
    return NextResponse.json(
      { error: "ไม่พบ Knowledge Base หรือ Knowledge Base ไม่ได้เปิดใช้งาน" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(Number(knowledgeBase.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  const result = await db.query(
    `
      SELECT
        d.id,
        d.document_title,
        d.document_source,
        d.document_type,
        d.status,
        d.internal_only,
        d.created_at,
        d.updated_at,
        COUNT(c.id)::int AS chunk_count
      FROM knowledge_documents d
      LEFT JOIN knowledge_chunks c ON c.document_id = d.id
      WHERE d.knowledge_base_id = $1
        AND d.tenant_id = $2
        AND d.status = 'active'
        AND d.internal_only = false
      GROUP BY d.id
      ORDER BY d.created_at DESC;
    `,
    [knowledgeBaseId, knowledgeBase.tenant_id],
  );

  return NextResponse.json({ documents: result.rows });
}

export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const knowledgeBaseId = parsePositiveInteger(id);

  if (knowledgeBaseId === null) {
    return NextResponse.json(
      { error: "Invalid Knowledge Base ID" },
      { status: 400 },
    );
  }

  const knowledgeBase = await loadKnowledgeBase(knowledgeBaseId);

  if (!knowledgeBase) {
    return NextResponse.json(
      { error: "ไม่พบ Knowledge Base หรือ Knowledge Base ไม่ได้เปิดใช้งาน" },
      { status: 404 },
    );
  }

  try {
    await assertTenantAccessible(Number(knowledgeBase.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  let body: CreateDocumentBody;

  try {
    body = (await request.json()) as CreateDocumentBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", message: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const content = typeof body.content === "string" ? body.content.trim() : "";

  if (!title) {
    return NextResponse.json(
      { error: "Validation error", message: "กรุณากรอกหัวข้อเอกสาร" },
      { status: 400 },
    );
  }

  if (!content) {
    return NextResponse.json(
      { error: "Validation error", message: "กรุณากรอกเนื้อหาเอกสาร" },
      { status: 400 },
    );
  }

  const client = await db.connect();
  let transactionActive = false;

  try {
    await client.query("BEGIN");
    transactionActive = true;

    const document = await insertTextDocumentWithChunks(client, {
      tenantId: knowledgeBase.tenant_id,
      knowledgeBaseId,
      title,
      content,
    });

    await client.query("COMMIT");
    transactionActive = false;

    return NextResponse.json({ document }, { status: 201 });
  } catch (error) {
    if (transactionActive) {
      await client.query("ROLLBACK").catch(() => undefined);
    }

    console.error("Create knowledge document failed:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "เกิดข้อผิดพลาดระหว่างสร้างเอกสาร",
      },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
