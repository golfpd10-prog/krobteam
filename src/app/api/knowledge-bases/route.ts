import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET() {
  try {
    const result = await db.query(`
      SELECT
        kb.id,
        kb.tenant_id,
        kb.kb_name,
        kb.kb_description,
        kb.status,
        kb.created_at,

        COUNT(DISTINCT d.id) AS document_count,
        COUNT(c.id)          AS chunk_count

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
        kb.created_at

      ORDER BY kb.created_at DESC;
    `);

    return NextResponse.json(result.rows);
  } catch (error) {
    console.error(error);

    return NextResponse.json(
      { error: "Database Error" },
      { status: 500 }
    );
  }
}