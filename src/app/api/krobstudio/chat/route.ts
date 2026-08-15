import { randomUUID } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";

import { addCredits, deductCredits } from "@/lib/credits";
import { db } from "@/lib/db";
import { generateAndReviewImageAsset } from "@/lib/image-creator";
import { readMediaFileFromUrl } from "@/lib/media-storage";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import { routeChatCompletion } from "@/lib/provider-router";
import { generateVideoAssetFile } from "@/lib/veo-video-creator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Same channel/session/message_logs pattern as
// src/app/api/secretary-mali/chat/route.ts, with its own constant
// user_id/channel pair so KrobStudio's thread never collides with Mali's in
// the shared `sessions`/`message_logs` tables.
const KROBSTUDIO_USER_ID = "krobstudio-owner";
const KROBSTUDIO_CHANNEL = "krobstudio";
const HISTORY_LIMIT = 10;
const MAX_QUESTION_LENGTH = 2000;
const IMAGE_GENERATION_CREDIT_COST = 15;
const VIDEO_PLAN_MODEL = "gpt-4.1-mini";
// Same model used for image-creator.ts's enhanceImagePromptForPoster --
// rewriting the Thai storyboard into one concise English Veo prompt is the
// same kind of single-purpose rewrite task, not the JSON-schema-constrained
// planning call, so it gets its own plain-text pass through a stronger
// model rather than fighting the planning model for space.
const VIDEO_PROMPT_ENHANCER_MODEL = "gpt-4o";

// Mirrors StudioCreateWizard.tsx's own VideoDuration/VIDEO_CREDIT_COST --
// duplicated rather than imported since that file is a client component
// bundle and this route is server-only, same split already used for
// IMAGE_GENERATION_CREDIT_COST/IMAGE_CREDIT_COST above. Keep both in sync
// by hand if the Owner's pricing ever changes.
type VideoDuration = "8" | "15" | "30";

const VIDEO_CREDIT_COST: Record<VideoDuration, number> = {
  "8": 35,
  "15": 60,
  "30": 105,
};

// Only "8" actually generates a real video right now -- Veo 3.1 caps a
// single generation at 8s (confirmed live, 2026-08-15: durationSeconds=15
// gets rejected with "Please provide a value between 4 and 8, inclusive").
// Longer clips need Veo's video-extend chaining, which is unverified
// against this plain-API setup and not built yet (see
// veo-video-creator.ts's own comment). 15/30 stay priced (so the UI's
// existing duration selector and credit math keep working) but rejected
// here before any credit is touched, same "never charge for what wasn't
// attempted" rule as the insufficient-credits path below.
const VEO_ENABLED_DURATIONS: VideoDuration[] = ["8"];

type StudioChatMode = "image" | "video";

type StudioChatRequestBody = {
  question?: unknown;
  tenantId?: unknown;
  sessionId?: unknown;
  mode?: unknown;
  referenceImageUrl?: unknown;
  videoDuration?: unknown;
};

function parseVideoDuration(value: unknown): VideoDuration {
  return value === "15" || value === "30" ? value : "8";
}

type TenantRow = {
  id: string;
  tenant_id: string;
  status: string;
};

type SessionRow = {
  session_id: string;
};

type MessageHistoryRow = {
  user_message: string | null;
  ai_message: string | null;
  created_at: string;
};

function parsePositiveInteger(value: unknown): number | null {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
  ) {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim();

    if (!/^\d+$/.test(normalized)) {
      return null;
    }

    const parsed = Number(normalized);

    return Number.isSafeInteger(parsed) && parsed > 0
      ? parsed
      : null;
  }

  return null;
}

function normalizeSessionId(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim();

  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      normalized,
    )
  ) {
    return null;
  }

  return normalized;
}

async function getTenant(
  tenantNumericId: number,
): Promise<TenantRow | null> {
  const result = await db.query<TenantRow>(
    `
      SELECT id, tenant_id, status
      FROM tenants
      WHERE id = $1
      LIMIT 1;
    `,
    [tenantNumericId],
  );

  return result.rows[0] ?? null;
}

async function resolveSession(
  client: PoolClient,
  requestedSessionId: string | null,
  tenantTextId: string,
): Promise<string> {
  if (requestedSessionId) {
    const existing = await client.query<SessionRow>(
      `
        SELECT session_id
        FROM sessions
        WHERE session_id = $1::uuid
          AND tenant_id = $2
          AND user_id = $3
          AND channel = $4
          AND status = 'active'
        LIMIT 1;
      `,
      [
        requestedSessionId,
        tenantTextId,
        KROBSTUDIO_USER_ID,
        KROBSTUDIO_CHANNEL,
      ],
    );

    if (existing.rows[0]) {
      await client.query(
        `
          UPDATE sessions
          SET updated_at = NOW(), last_activity = NOW()
          WHERE session_id = $1::uuid;
        `,
        [requestedSessionId],
      );

      return requestedSessionId;
    }
  }

  const newSessionId = randomUUID();

  await client.query(
    `
      INSERT INTO sessions (
        session_id, user_id, channel, status, memory, context,
        tenant_id, created_at, updated_at, last_activity
      )
      VALUES (
        $1::uuid, $2, $3, 'active', '{}'::jsonb, '{}'::jsonb,
        $4, NOW(), NOW(), NOW()
      );
    `,
    [newSessionId, KROBSTUDIO_USER_ID, KROBSTUDIO_CHANNEL, tenantTextId],
  );

  return newSessionId;
}

async function loadHistory(
  client: PoolClient,
  sessionId: string,
): Promise<MessageHistoryRow[]> {
  const result = await client.query<MessageHistoryRow>(
    `
      SELECT user_message, ai_message, created_at
      FROM (
        SELECT id, user_message, ai_message, created_at
        FROM message_logs
        WHERE session_id = $1::uuid
        ORDER BY created_at DESC, id DESC
        LIMIT $2
      ) recent_messages
      ORDER BY created_at ASC, id ASC;
    `,
    [sessionId, HISTORY_LIMIT],
  );

  return result.rows;
}

async function appendMessageLog(input: {
  sessionId: string;
  tenantTextId: string;
  question: string;
  answer: string;
  metadata: Record<string, unknown>;
}): Promise<void> {
  await db.query(
    `
      INSERT INTO message_logs (
        session_id, user_id, channel, user_message, ai_message,
        created_at, tenant_id, metadata
      )
      VALUES ($1::uuid, $2, $3, $4, $5, NOW(), $6, $7::jsonb);
    `,
    [
      input.sessionId,
      KROBSTUDIO_USER_ID,
      KROBSTUDIO_CHANNEL,
      input.question,
      input.answer,
      input.tenantTextId,
      JSON.stringify(input.metadata),
    ],
  );

  await db.query(
    `
      UPDATE sessions
      SET updated_at = NOW(), last_activity = NOW()
      WHERE session_id = $1::uuid;
    `,
    [input.sessionId],
  );
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();

  let body: StudioChatRequestBody;

  try {
    body = (await request.json()) as StudioChatRequestBody;
  } catch {
    return NextResponse.json(
      {
        error: "Invalid request body",
        message: "Request body must be valid JSON",
      },
      { status: 400 },
    );
  }

  const question =
    typeof body.question === "string" ? body.question.trim() : "";

  if (!question) {
    return NextResponse.json(
      { error: "Validation error", message: "question is required" },
      { status: 400 },
    );
  }

  if (question.length > MAX_QUESTION_LENGTH) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `question must not exceed ${MAX_QUESTION_LENGTH} characters`,
      },
      { status: 400 },
    );
  }

  const mode: StudioChatMode = body.mode === "video" ? "video" : "image";
  const videoDuration = parseVideoDuration(body.videoDuration);

  const referenceImageUrl =
    typeof body.referenceImageUrl === "string" &&
    body.referenceImageUrl.trim()
      ? body.referenceImageUrl.trim()
      : null;

  const requestedTenantId = parsePositiveInteger(body.tenantId);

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

  const requestedSessionId =
    body.sessionId === undefined ||
    body.sessionId === null ||
    body.sessionId === ""
      ? null
      : normalizeSessionId(body.sessionId);

  if (
    body.sessionId !== undefined &&
    body.sessionId !== null &&
    body.sessionId !== "" &&
    requestedSessionId === null
  ) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "sessionId must be a valid UUID",
      },
      { status: 400 },
    );
  }

  const tenant = await getTenant(tenantId);

  if (!tenant || tenant.status !== "active") {
    return NextResponse.json(
      {
        error: "Tenant not found",
        message: "Active tenant could not be found",
      },
      { status: 404 },
    );
  }

  // Session resolve + history read is its own short transaction -- kept
  // separate from (and well before) the image-generation call below, which
  // per image-creator.ts's own timing notes can take 170-240s (up to ~8min
  // with the one QA retry). Holding a checked-out pool client (max: 10,
  // see src/lib/db.ts) idle in an open transaction for that long would risk
  // starving the pool under a handful of concurrent Owners chatting at
  // once -- so nothing below this point runs inside a held transaction.
  const sessionClient = await db.connect();
  let sessionId: string;
  let history: MessageHistoryRow[];

  try {
    await sessionClient.query("BEGIN");
    sessionId = await resolveSession(
      sessionClient,
      requestedSessionId,
      tenant.tenant_id,
    );
    history = await loadHistory(sessionClient, sessionId);
    await sessionClient.query("COMMIT");
  } catch (error) {
    await sessionClient.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    sessionClient.release();
  }

  // Rejected before any credit is touched -- see VEO_ENABLED_DURATIONS'
  // own comment on why 15/30 aren't real yet despite being priced/selectable
  // in the wizard's UI.
  if (mode === "video" && !VEO_ENABLED_DURATIONS.includes(videoDuration)) {
    const notYetAnswer = `ตอนนี้ระบบสร้างวิดีโอจริงรองรับเฉพาะความยาว 8 วินาทีค่ะ ความยาว ${videoDuration} วินาทียังอยู่ระหว่างพัฒนา`;

    await appendMessageLog({
      sessionId,
      tenantTextId: tenant.tenant_id,
      question,
      answer: notYetAnswer,
      metadata: {
        type: "krobstudio_video_duration_not_supported",
        videoDuration,
      },
    });

    return NextResponse.json({
      sessionId,
      question,
      answer: notYetAnswer,
      asset: null,
      insufficientCredits: false,
      creditsDeducted: 0,
      historyCount: history.length,
      processingTimeMs: Date.now() - startedAt,
    });
  }

  const creditCost =
    mode === "video" ? VIDEO_CREDIT_COST[videoDuration] : IMAGE_GENERATION_CREDIT_COST;
  const creditType = mode === "video" ? "studio_video" : "studio_image";

  // Credits are checked/deducted BEFORE the AI call, and never after --
  // an Owner who can't afford the generation must never be charged for one
  // that was attempted anyway.
  const creditsGranted = await deductCredits(
    tenantId,
    creditCost,
    creditType,
    null,
  );

  if (!creditsGranted) {
    const insufficientAnswer = `เครดิตไม่พอสำหรับสร้าง${mode === "video" ? "วิดีโอ" : "ภาพ"}นี้ค่ะ (ต้องใช้ ${creditCost} เครดิต) กรุณาเติมเครดิตก่อนนะคะ`;

    await appendMessageLog({
      sessionId,
      tenantTextId: tenant.tenant_id,
      question,
      answer: insufficientAnswer,
      metadata: {
        type: "krobstudio_insufficient_credits",
        mode,
        creditsRequired: creditCost,
      },
    });

    return NextResponse.json({
      sessionId,
      question,
      answer: insufficientAnswer,
      asset: null,
      insufficientCredits: true,
      creditsDeducted: 0,
      historyCount: history.length,
      processingTimeMs: Date.now() - startedAt,
    });
  }

  const title =
    question.length > 80 ? `${question.slice(0, 77)}...` : question;

  // Plan-then-generate, same two-step shape as the image path's own
  // enhance-then-generate (image-creator.ts's enhanceImagePromptForPoster
  // -> client.images.generate) -- first a cheap storyboard plan via plain
  // chat completion, then a real Veo call whose prompt is built from that
  // plan's own content. Kept as a separate branch from the image path
  // below rather than routing through video-creator.ts's runVideoCreator,
  // which requires a full Marketing Workflow context (managerAnalysis/
  // strategyBrief/contentWriterOutput) KrobStudio doesn't have -- same
  // reasoning as why the image path calls generateAndReviewImageAsset
  // directly instead of runImageCreator.
  if (mode === "video") {
    try {
      const completion = await routeChatCompletion({
        tenantId,
        departmentKey: "krobstudio",
        employeeKey: "krobstudio_video_plan",
        model: VIDEO_PLAN_MODEL,
        temperature: 0.5,
        messages: [
          {
            role: "system",
            content: [
              "คุณช่วยเจ้าของร้านวางแผนคลิปวิดีโอสั้นสำหรับโซเชียลมีเดีย",
              "ตอบเป็น storyboard แบบสั้นกระชับ แบ่งเป็นช็อตๆ (ช็อต 1, ช็อต 2, ...) แต่ละช็อตบอกภาพที่เห็นและความยาวโดยประมาณ",
              "ตอบเป็นภาษาไทยเท่านั้น",
              "ห้ามแต่งราคาหรือรายละเอียดสินค้าที่ไม่มีในคำอธิบาย",
            ].join("\n"),
          },
          { role: "user", content: question },
        ],
      });

      const storyboard = completion.content?.trim();

      if (!storyboard) {
        throw new Error("AI did not return a storyboard");
      }

      // Veo's own prompt field caps at 480 input tokens (confirmed via
      // `models.list`, 2026-08-15) -- the Thai storyboard above is written
      // for a human to read, not sized or worded for that limit, so it
      // gets rewritten into one concise English prompt first, same
      // "dedicated rewrite pass through a stronger model" convention as
      // image-creator.ts's enhanceImagePromptForPoster (its own comment
      // explains why a single-purpose plain-text call does this better
      // than asking the JSON-schema planning call to also produce
      // publish-ready prose).
      const enhancerCompletion = await routeChatCompletion({
        tenantId,
        departmentKey: "krobstudio",
        employeeKey: "krobstudio_video_plan",
        model: VIDEO_PROMPT_ENHANCER_MODEL,
        temperature: 0.6,
        messages: [
          {
            role: "system",
            content: [
              "You are an expert AI video prompt engineer for a short-form social media product video generator (Veo).",
              "You receive a Thai shot-list/storyboard plan and rewrite it into ONE concise English prompt describing subject, scene, action, camera direction, motion, lighting, mood, and pacing for a single short continuous clip.",
              "Rules:",
              "- Keep it under 350 words -- the target model has a hard input limit.",
              "- Describe one continuous shot/scene, not a multi-shot edit -- this call generates a single unbroken clip, so pick the storyboard's strongest opening moment/hook and describe that scene in full detail rather than trying to cram every shot in.",
              "- Never invent product details, price, or branding not present in the brief below.",
              "- Never mention any AI model or provider name.",
              "- Respond with only the rewritten prompt itself, in English, no preamble.",
            ].join("\n"),
          },
          {
            role: "user",
            content: [
              `Original request: ${question}`,
              "",
              "Storyboard plan to rewrite into one video-generation prompt:",
              storyboard,
            ].join("\n"),
          },
        ],
      });

      const videoPrompt = enhancerCompletion.content?.trim() || question;

      const generated = await generateVideoAssetFile({
        prompt: videoPrompt,
        durationSeconds: Number(videoDuration),
        model: "fast",
        mediaSubdirectory: `krobstudio/${tenantId}`,
        filename: "video.mp4",
      });

      const assetInsert = await db.query<{
        id: string;
        file_url: string;
        created_at: string;
      }>(
        `
          INSERT INTO studio_assets (
            tenant_id, type, file_url, source, prompt_used,
            created_by_session_id
          )
          VALUES ($1, 'video', $2, 'chat', $3, $4::uuid)
          RETURNING id, file_url, created_at;
        `,
        [tenantId, generated.url, question, sessionId],
      );

      const assetRow = assetInsert.rows[0];
      const answer = `${storyboard}\n\nสร้างวิดีโอให้แล้วค่ะ`;

      await appendMessageLog({
        sessionId,
        tenantTextId: tenant.tenant_id,
        question,
        answer,
        metadata: {
          type: "krobstudio_video",
          asset: {
            id: Number(assetRow.id),
            type: "video",
            fileUrl: assetRow.file_url,
          },
          videoDuration,
          creditsDeducted: creditCost,
        },
      });

      return NextResponse.json({
        sessionId,
        question,
        answer,
        asset: {
          id: Number(assetRow.id),
          type: "video",
          fileUrl: assetRow.file_url,
        },
        insufficientCredits: false,
        creditsDeducted: creditCost,
        historyCount: history.length,
        processingTimeMs: Date.now() - startedAt,
      });
    } catch (error) {
      await addCredits(tenantId, creditCost, "manual_adjustment");

      console.error("KrobStudio video generation failed:", error);

      const failureAnswer =
        "ขออภัยค่ะ สร้างวิดีโอไม่สำเร็จ ระบบคืนเครดิตให้แล้ว ลองใหม่อีกครั้งได้เลยค่ะ";

      await appendMessageLog({
        sessionId,
        tenantTextId: tenant.tenant_id,
        question,
        answer: failureAnswer,
        metadata: {
          type: "krobstudio_generation_failed",
          mode,
          error: error instanceof Error ? error.message : "Unknown error",
          creditsRefunded: creditCost,
        },
      });

      return NextResponse.json(
        {
          sessionId,
          question,
          answer: failureAnswer,
          asset: null,
          insufficientCredits: false,
          creditsDeducted: 0,
          historyCount: history.length,
          processingTimeMs: Date.now() - startedAt,
        },
        { status: 502 },
      );
    }
  }

  try {
    const referenceImageFile = referenceImageUrl
      ? await readMediaFileFromUrl(referenceImageUrl)
      : null;

    const generated = await generateAndReviewImageAsset({
      tenantId,
      mediaSubdirectory: `krobstudio/${tenantId}`,
      referenceImage: referenceImageFile
        ? {
            base64: referenceImageFile.data.toString("base64"),
            mimeType: referenceImageFile.mimeType,
          }
        : null,
      requestText: question,
      contentCaption: "",
      asset: {
        sequence: 1,
        imagePrompt: question,
        negativePrompt:
          "blurry, distorted text, extra limbs, watermark, low quality, disfigured",
        aspectRatio: "1:1",
        textOverlay: null,
        title,
        visualConcept: question,
        subject: question,
        environment: "ตามคำอธิบายของลูกค้า",
        mood: "สดใส เป็นมิตร เหมาะกับโซเชียลมีเดีย",
      },
    });

    const assetInsert = await db.query<{
      id: string;
      file_url: string;
      created_at: string;
    }>(
      `
        INSERT INTO studio_assets (
          tenant_id, type, file_url, source, prompt_used,
          created_by_session_id
        )
        VALUES ($1, 'image', $2, 'chat', $3, $4::uuid)
        RETURNING id, file_url, created_at;
      `,
      [tenantId, generated.imageUrl, question, sessionId],
    );

    const assetRow = assetInsert.rows[0];

    const answer = generated.qaReport.passed
      ? "สร้างภาพให้แล้วค่ะ"
      : `สร้างภาพให้แล้วค่ะ แต่ระบบตรวจพบจุดที่อาจไม่ตรงกับที่ขอ: ${generated.qaReport.summary} ลองดูแล้วบอกได้เลยถ้าอยากให้แก้ไขค่ะ`;

    await appendMessageLog({
      sessionId,
      tenantTextId: tenant.tenant_id,
      question,
      answer,
      metadata: {
        type: "krobstudio_image",
        asset: {
          id: Number(assetRow.id),
          type: "image",
          fileUrl: assetRow.file_url,
        },
        qaPassed: generated.qaReport.passed,
        qaSummary: generated.qaReport.summary,
        creditsDeducted: creditCost,
      },
    });

    return NextResponse.json({
      sessionId,
      question,
      answer,
      asset: {
        id: Number(assetRow.id),
        type: "image",
        fileUrl: assetRow.file_url,
      },
      qaPassed: generated.qaReport.passed,
      insufficientCredits: false,
      creditsDeducted: creditCost,
      historyCount: history.length,
      processingTimeMs: Date.now() - startedAt,
    });
  } catch (error) {
    // Generation failed outright (no image was ever produced) -- refund
    // the credit rather than charging for nothing. A QA-flagged-but-
    // generated image (the `if (!generated...)` path above) is NOT
    // refunded: a real image was produced and the real OpenAI cost was
    // already incurred either way.
    await addCredits(tenantId, creditCost, "manual_adjustment");

    console.error("KrobStudio chat generation failed:", error);

    const failureAnswer =
      "ขออภัยค่ะ สร้างภาพไม่สำเร็จ ระบบคืนเครดิตให้แล้ว ลองใหม่อีกครั้งได้เลยค่ะ";

    await appendMessageLog({
      sessionId,
      tenantTextId: tenant.tenant_id,
      question,
      answer: failureAnswer,
      metadata: {
        type: "krobstudio_generation_failed",
        mode,
        error: error instanceof Error ? error.message : "Unknown error",
        creditsRefunded: creditCost,
      },
    });

    return NextResponse.json(
      {
        sessionId,
        question,
        answer: failureAnswer,
        asset: null,
        insufficientCredits: false,
        creditsDeducted: 0,
        historyCount: history.length,
        processingTimeMs: Date.now() - startedAt,
      },
      { status: 502 },
    );
  }
}
