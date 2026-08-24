import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";

import { db } from "@/lib/db";
import { readMediaFileFromUrl } from "@/lib/media-storage";
import {
  routeChatCompletion,
  type ChatContentPart,
} from "@/lib/provider-router";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const dynamic = "force-dynamic";

const TEXT_ONLY_MODEL = "gpt-4.1-mini";
// Dedicated vision-capable model, same reasoning as qa-image-reviewer.ts's
// own IMAGE_QA_MODEL: TEXT_ONLY_MODEL is a "mini" model picked for
// cheap/fast text, with no guarantee of strong vision quality -- this is
// the one call in this route that actually looks at a picture.
const CAPTION_VISION_MODEL = "gpt-4o";
const MAX_BRIEF_LENGTH = 1000;

// Must match StudioPostTab.tsx's own MAX_VISION_IMAGE_DIMENSION -- the
// client resizes a freshly-picked file to this same cap before ever
// reaching this route, so the studioAssetId path below resizes to match
// rather than sending a much bigger image (and paying much more in vision
// tokens) just because the source happened to already be stored on disk.
// Real risk, not hypothetical: studio_assets.source = 'upload' rows (see
// assets/route.ts's POST handler) are saved at whatever size the Owner
// originally uploaded, up to 50MB, with no resize at save time -- unlike
// source = 'chat' rows, which are always gpt-image-1 output already
// bounded at <= 1536px on its longest side (see image-creator.ts's
// GptImageSize) and so never actually need shrinking here in practice.
const MAX_VISION_IMAGE_DIMENSION = 1568;

// U+0E00-U+0E7F is the full Thai Unicode block -- written as an escape
// range rather than literal characters to avoid any source-encoding
// ambiguity.
const THAI_CHAR_PATTERN = /[\u0E00-\u0E7F]/;

type StudioAssetImageRow = {
  file_url: string;
  type: "image" | "video";
};

// Resolves the studioAssetId a client passed into actual image bytes,
// scoped to the requesting tenant (never trusts a client-supplied
// tenantId elsewhere in the file to reach another tenant's asset). Reads
// straight off disk via readMediaFileFromUrl() -- the same
// fetch-a-stored-file-server-side pattern image-creator.ts's own
// enhanceImagePromptForPoster already uses for a reference image -- rather
// than looping back through an HTTP fetch to this app's own /media/...
// route. Returns null (silently falls back to text-only) for a video
// asset, an asset that doesn't belong to this tenant, or a file that
// somehow no longer exists on disk -- none of these are the caller's
// fault, so this never throws.
async function loadTenantAssetImage(
  tenantId: number,
  studioAssetId: number,
): Promise<{ imageBase64: string; mimeType: string } | null> {
  const result = await db.query<StudioAssetImageRow>(
    `SELECT file_url, type FROM studio_assets WHERE id = $1 AND tenant_id = $2 LIMIT 1;`,
    [studioAssetId, tenantId],
  );

  const row = result.rows[0];

  if (!row || row.type !== "image") {
    return null;
  }

  const file = await readMediaFileFromUrl(row.file_url);

  if (!file) {
    return null;
  }

  // fit: "inside" + withoutEnlargement means this only ever shrinks a
  // larger-than-cap image and is a cheap no-op for one already within it
  // (every gpt-image-1-generated asset, in practice) -- never upscales.
  // Re-encoded as JPEG same as the client path, both for a predictable
  // output size and so this route's two image sources cost the same
  // vision tokens for the same effective resolution.
  const resized = await sharp(file.data)
    .resize({
      width: MAX_VISION_IMAGE_DIMENSION,
      height: MAX_VISION_IMAGE_DIMENSION,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 85 })
    .toBuffer();

  return { imageBase64: resized.toString("base64"), mimeType: "image/jpeg" };
}

// Free -- a plain chat-completion call, not an image generation, so this
// never touches deductCredits, even on the vision path below. Used by the
// "โพสต์" tab's "AI ช่วยคิดแคปชั่น (ฟรี)" button.
export async function POST(request: NextRequest) {
  let body: {
    tenantId?: unknown;
    brief?: unknown;
    studioAssetId?: unknown;
    imageBase64?: unknown;
    mimeType?: unknown;
  };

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

  // Two ways a caller can supply an image: studioAssetId (an already
  // -stored asset -- this route fetches the bytes itself, see
  // loadTenantAssetImage above) or imageBase64+mimeType directly (a
  // freshly-picked file that only exists in the browser so far, resized
  // and base64-encoded client-side before this route ever sees it -- see
  // StudioPostTab.tsx's handleSuggestCaption). At most one is meaningful
  // at a time; studioAssetId wins if a caller somehow sent both.
  const studioAssetId =
    typeof body.studioAssetId === "number" &&
    Number.isSafeInteger(body.studioAssetId)
      ? body.studioAssetId
      : null;

  let image: { imageBase64: string; mimeType: string } | null = null;

  if (studioAssetId !== null) {
    image = await loadTenantAssetImage(tenantId, studioAssetId);
  } else if (
    typeof body.imageBase64 === "string" &&
    body.imageBase64.length > 0 &&
    typeof body.mimeType === "string" &&
    body.mimeType.length > 0
  ) {
    image = { imageBase64: body.imageBase64, mimeType: body.mimeType };
  }

  async function requestCaption(
    withImage: { imageBase64: string; mimeType: string } | null,
  ): Promise<string | null> {
    const userContent: string | ChatContentPart[] = withImage
      ? [
          { type: "text", text: brief },
          {
            type: "image",
            imageBase64: withImage.imageBase64,
            mimeType: withImage.mimeType,
            // "auto", not "high" -- this is a caption (does the text
            // match what's roughly in frame), not qa-image-reviewer.ts's
            // factual QA pass (does small text/a price/a logo read
            // correctly), so it doesn't need that route's own reason for
            // always paying for high-detail tiling.
            detail: "auto",
          },
        ]
      : brief;

    const completion = await routeChatCompletion({
      tenantId,
      departmentKey: "krobstudio",
      employeeKey: "krobstudio_caption",
      model: withImage ? CAPTION_VISION_MODEL : TEXT_ONLY_MODEL,
      temperature: 0.7,
      messages: [
        {
          role: "system",
          content: [
            "คุณช่วยเจ้าของร้านเขียนแคปชั่นโพสต์โซเชียลมีเดีย ให้อ่านสนุก เป็นธรรมชาติ ไม่ดูเหมือนโฆษณาแข็งๆ",
            "ตอบเป็นภาษาไทยเท่านั้น",
            "แคปชั่นต้องมีโครงสร้าง 3 ส่วนเสมอ เว้นบรรทัดว่างคั่นระหว่างแต่ละส่วน:",
            "1) Hook เปิดเรื่องดึงความสนใจ ความยาวประมาณ 1 บรรทัด",
            "2) เนื้อหา 1-2 ย่อหน้าสั้นๆ อธิบายจุดขายหรือประโยชน์ ตรงกับคำอธิบาย/ภาพจริงที่ได้รับ",
            "3) แฮชแท็กที่เกี่ยวข้องปิดท้าย 4-6 แท็ก คิดขึ้นเองให้เหมาะกับเนื้อหาและสินค้าในโพสต์นี้โดยเฉพาะ ไม่ใช้ชุดแท็กตายตัวซ้ำทุกครั้ง",
            withImage
              ? "ดูภาพจริงที่แนบมาประกอบเสมอ เนื้อหาในส่วนที่ 2 ต้องสะท้อนสิ่งที่เห็นจริงในภาพ ไม่ใช่แค่เดาจากคำอธิบายสั้นๆ ที่ให้มา"
              : "ให้เนื้อหาตรงจากคำอธิบายที่ได้รับ",
            "ห้ามแต่งราคา โปรโมชั่น หรือรายละเอียดสินค้าที่ไม่มีในคำอธิบายหรือในภาพ",
            "ตอบเฉพาะข้อความแคปชั่นทั้ง 3 ส่วน ไม่ต้องมีคำนำหรือคำอธิบายเพิ่มเติม",
          ].join("\n"),
        },
        {
          role: "user",
          content: userContent,
        },
      ],
    });

    // Also root-caused 2026-08-23, same test pass as the Thai-language
    // check below: gpt-4o occasionally invents a markdown image link
    // (pointing at a stock-photo site it hallucinated, not a real URL)
    // alongside an otherwise-fine Thai caption. The system prompt already
    // says "answer with caption text only" -- a real caption never
    // legitimately contains markdown link/image syntax, so stripping it
    // is safe rather than risking a false-positive retry over it.
    const raw = completion.content?.trim();

    return raw
      ? raw.replace(/!?\[[^\]]*\]\([^)]*\)/g, "").trim() || null
      : null;
  }

  let caption = await requestCaption(image);

  // Root-caused 2026-08-23 against a real vision call (gpt-4o occasionally
  // sampling an English refusal -- "I'm sorry, I can't assist with that."
  // -- for an ordinary, unobjectionable product photo; not reproducible
  // with a short prompt against the same image, so this is sampling
  // variance around this route's own multi-constraint system prompt, not
  // a hard content-policy wall). The system prompt above already demands
  // Thai-only, so a response with zero Thai characters is essentially
  // never a real caption -- treat it as a failed attempt and retry once
  // text-only (no image), rather than ever showing a stray English
  // refusal (or something equally broken) in the Owner's caption box.
  if (image && (!caption || !THAI_CHAR_PATTERN.test(caption))) {
    caption = await requestCaption(null);
  }

  if (!caption) {
    return NextResponse.json(
      { error: "AI did not return a caption" },
      { status: 502 },
    );
  }

  return NextResponse.json({ caption });
}
