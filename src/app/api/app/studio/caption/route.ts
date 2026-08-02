import { NextRequest, NextResponse } from "next/server";

import { routeChatCompletion } from "@/lib/provider-router";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

const DEFAULT_MODEL = "gpt-4.1-mini";
const MAX_BRIEF_LENGTH = 1000;

// Free -- a plain chat-completion call, not an image generation, so this
// never touches deductCredits. Used by the "โพสต์" tab's "AI ช่วยคิดแคปชั่น
// (ฟรี)" button.
export async function POST(request: NextRequest) {
  let body: { tenantId?: unknown; brief?: unknown };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }

  const requestedTenantId =
    typeof body.tenantId === "number" && Number.isSafeInteger(body.tenantId)
      ? body.tenantId
      : null;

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

  const brief = typeof body.brief === "string" ? body.brief.trim() : "";

  if (!brief) {
    return NextResponse.json(
      { error: "Validation error", message: "brief is required" },
      { status: 400 },
    );
  }

  if (brief.length > MAX_BRIEF_LENGTH) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `brief must not exceed ${MAX_BRIEF_LENGTH} characters`,
      },
      { status: 400 },
    );
  }

  const completion = await routeChatCompletion({
    tenantId,
    departmentKey: "krobstudio",
    employeeKey: "krobstudio_caption",
    model: DEFAULT_MODEL,
    temperature: 0.7,
    messages: [
      {
        role: "system",
        content: [
          "คุณช่วยเจ้าของร้านคิดแคปชั่นโพสต์โซเชียลมีเดียสั้นๆ ที่อ่านสนุก เป็นธรรมชาติ ไม่ดูเหมือนโฆษณาแข็งๆ",
          "ตอบเป็นภาษาไทยเท่านั้น",
          "ให้แคปชั่นตรงจากคำอธิบายที่ได้รับ ห้ามแต่งราคา โปรโมชั่น หรือรายละเอียดสินค้าที่ไม่มีในคำอธิบาย",
          "ตอบเฉพาะข้อความแคปชั่น ไม่ต้องมีคำนำหรือคำอธิบายเพิ่มเติม",
        ].join("\n"),
      },
      {
        role: "user",
        content: brief,
      },
    ],
  });

  const caption = completion.content?.trim();

  if (!caption) {
    return NextResponse.json(
      { error: "AI did not return a caption" },
      { status: 502 },
    );
  }

  return NextResponse.json({ caption });
}
