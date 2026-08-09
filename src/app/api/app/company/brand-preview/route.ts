import { NextRequest, NextResponse } from "next/server";

import { BRAND_TONE_LABEL, isBrandTone } from "@/lib/brand-identity-types";
import { routeChatCompletion } from "@/lib/provider-router";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

const DEFAULT_MODEL = "gpt-4.1-mini";

type BrandPreviewBody = {
  tenantId?: unknown;
  toneOfVoice?: unknown;
  targetAudience?: unknown;
  brandKeywords?: unknown;
};

// Live preview for Company's "ตัวตนแบรนด์" tab -- "ตัวอย่างข้อความจากมะลิ"
// with a regenerate button, per Owner's exact P1-5 spec. Same
// departmentKey/employeeKey ("secretary_mali") as
// /api/secretary-mali/chat, and the same free-plain-chat-completion
// pattern as /api/app/studio/caption -- this is a demonstration of tone,
// not real content, so it never touches deductCredits.
export async function POST(request: NextRequest) {
  let body: BrandPreviewBody;

  try {
    body = (await request.json()) as BrandPreviewBody;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const requestedTenantId =
    typeof body.tenantId === "number" ? body.tenantId : null;

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  if (!isBrandTone(body.toneOfVoice)) {
    return NextResponse.json(
      { error: "กรุณาเลือกโทนเสียงของแบรนด์ก่อน" },
      { status: 400 },
    );
  }

  const targetAudience =
    typeof body.targetAudience === "string" ? body.targetAudience.trim() : "";
  const brandKeywords = Array.isArray(body.brandKeywords)
    ? body.brandKeywords.filter(
        (keyword): keyword is string => typeof keyword === "string",
      )
    : [];

  const briefLines = [
    `โทนเสียงแบรนด์: ${BRAND_TONE_LABEL[body.toneOfVoice]}`,
    targetAudience && `กลุ่มลูกค้าเป้าหมาย: ${targetAudience}`,
    brandKeywords.length > 0 &&
      `คำที่แบรนด์ใช้เป็นประจำ: ${brandKeywords.join(", ")}`,
  ].filter((line): line is string => Boolean(line));

  const completion = await routeChatCompletion({
    tenantId,
    departmentKey: "secretary_mali",
    employeeKey: "secretary_mali",
    model: DEFAULT_MODEL,
    temperature: 0.8,
    messages: [
      {
        role: "system",
        content: [
          "คุณคือมะลิ เลขาส่วนตัวของเจ้าของร้าน กำลังสาธิตให้เจ้าของร้านฟังว่าถ้าตั้งค่าโทนเสียงแบรนด์แบบนี้ คุณจะพูดแทนแบรนด์อย่างไร",
          "เขียนข้อความตัวอย่างสั้นๆ 2-3 ประโยค เหมือนเป็นโพสต์โซเชียลมีเดียหรือข้อความทักทายลูกค้า ให้ตรงกับโทนเสียง กลุ่มลูกค้าเป้าหมาย และคำที่แบรนด์ใช้เป็นประจำที่ได้รับ",
          "ห้ามแต่งชื่อสินค้า ราคา หรือโปรโมชั่นที่ไม่มีในข้อมูลที่ได้รับ",
          "ตอบเป็นภาษาไทยเท่านั้น ตอบเฉพาะข้อความตัวอย่าง ไม่ต้องมีคำนำ",
        ].join("\n"),
      },
      {
        role: "user",
        content: briefLines.join("\n"),
      },
    ],
  });

  const preview = completion.content?.trim();

  if (!preview) {
    return NextResponse.json(
      { error: "AI did not return a preview" },
      { status: 502 },
    );
  }

  return NextResponse.json({ preview });
}
