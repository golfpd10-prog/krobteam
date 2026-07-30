import { NextRequest, NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth-session";
import { db } from "@/lib/db";
import { insertTextDocumentWithChunks } from "@/lib/knowledge-documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type OnboardingBody = {
  businessDescription?: unknown;
  shippingPolicy?: unknown;
  faq?: unknown;
};

function buildDocumentContent(fields: {
  businessDescription: string;
  shippingPolicy: string;
  faq: string;
}): string {
  const sections: string[] = [];

  if (fields.businessDescription) {
    sections.push(`สินค้า/บริการที่ขาย:\n${fields.businessDescription}`);
  }

  if (fields.shippingPolicy) {
    sections.push(`นโยบายจัดส่ง-คืนสินค้า:\n${fields.shippingPolicy}`);
  }

  if (fields.faq) {
    sections.push(`คำถามที่ลูกค้าถามบ่อย:\n${fields.faq}`);
  }

  return sections.join("\n\n");
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (user.tenantId === null) {
    return NextResponse.json(
      { error: "Owner account has no tenant" },
      { status: 403 },
    );
  }

  let body: OnboardingBody;

  try {
    body = (await request.json()) as OnboardingBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", message: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const businessDescription =
    typeof body.businessDescription === "string"
      ? body.businessDescription.trim()
      : "";
  const shippingPolicy =
    typeof body.shippingPolicy === "string" ? body.shippingPolicy.trim() : "";
  const faq = typeof body.faq === "string" ? body.faq.trim() : "";

  const content = buildDocumentContent({ businessDescription, shippingPolicy, faq });

  if (content) {
    const kbResult = await db.query<{ id: string }>(
      `SELECT id FROM knowledge_bases WHERE tenant_id = $1 AND status = 'active' ORDER BY created_at ASC LIMIT 1;`,
      [user.tenantId],
    );

    const knowledgeBase = kbResult.rows[0];

    if (knowledgeBase) {
      const client = await db.connect();
      let transactionActive = false;

      try {
        await client.query("BEGIN");
        transactionActive = true;

        await insertTextDocumentWithChunks(client, {
          tenantId: String(user.tenantId),
          knowledgeBaseId: Number(knowledgeBase.id),
          title: "ข้อมูลร้านจากขั้นตอนเริ่มต้นใช้งาน",
          content,
        });

        await client.query("COMMIT");
        transactionActive = false;
      } catch (error) {
        if (transactionActive) {
          await client.query("ROLLBACK").catch(() => undefined);
        }

        console.error("Onboarding document creation failed:", error);

        return NextResponse.json(
          { error: "เกิดข้อผิดพลาดระหว่างบันทึกข้อมูล" },
          { status: 500 },
        );
      } finally {
        client.release();
      }
    }
  }

  await db.query(
    `UPDATE tenants SET onboarding_completed_at = NOW() WHERE id = $1;`,
    [user.tenantId],
  );

  return NextResponse.json({ message: "บันทึกข้อมูลสำเร็จ" });
}
