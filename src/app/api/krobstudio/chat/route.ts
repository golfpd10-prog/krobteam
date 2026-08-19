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
import {
  IMAGE_GENERATION_CREDIT_COST,
  VIDEO_GENERATION_CREDIT_COST,
  type VideoDuration,
} from "@/lib/studio-generation-costs";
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
const VIDEO_PLAN_MODEL = "gpt-4.1-mini";
// Same model used for image-creator.ts's enhanceImagePromptForPoster --
// rewriting the Thai storyboard into one concise English Veo prompt is the
// same kind of single-purpose rewrite task, not the JSON-schema-constrained
// planning call, so it gets its own plain-text pass through a stronger
// model rather than fighting the planning model for space.
const VIDEO_PROMPT_ENHANCER_MODEL = "gpt-4o";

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
  // Script-review flow (video only) -- see the video branch's own comment.
  reviewScript?: unknown;
  approvedStoryboard?: unknown;
  previousStoryboard?: unknown;
  revisionFeedback?: unknown;
};

function parseOptionalTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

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

/**
 * The storyboard-plan step -- LLM-only (VIDEO_PLAN_MODEL, cheap), no Veo
 * call reachable from here, never deducts credits. Shared by both the
 * plan-only script-review path and the one-shot (review-off) path, and by
 * both a fresh plan and a revision (when previousStoryboard/revisionFeedback
 * are given) -- one function so the two call sites can't drift.
 */
async function generateVideoStoryboard(input: {
  tenantId: number;
  question: string;
  previousStoryboard?: string | null;
  revisionFeedback?: string | null;
}): Promise<string> {
  const isRevision = Boolean(
    input.previousStoryboard && input.revisionFeedback,
  );

  const completion = await routeChatCompletion({
    tenantId: input.tenantId,
    departmentKey: "krobstudio",
    employeeKey: "krobstudio_video_plan",
    model: VIDEO_PLAN_MODEL,
    temperature: 0.5,
    messages: [
      {
        role: "system",
        content: [
          "คุณช่วยเจ้าของร้านวางแผนคลิปวิดีโอสั้นสำหรับโซเชียลมีเดีย",
          "ตอบเป็น storyboard แบบสั้นกระชับ เริ่มด้วยบรรยากาศ/อารมณ์โดยรวมของคลิป 1 บรรทัด (เช่น สดใสเป็นมิตร, หรูหราเรียบง่าย, สนุกกระตือรือร้น) แล้วตามด้วยช็อตๆ (ช็อต 1, ช็อต 2, ...) แต่ละช็อตบอกภาพที่เห็นและความยาวโดยประมาณ",
          "ตอบเป็นภาษาไทยเท่านั้น",
          "ห้ามแต่งราคาหรือรายละเอียดสินค้าที่ไม่มีในคำอธิบาย",
          ...(isRevision
            ? [
                "นี่คือการแก้ไข storyboard เดิมตามคำแนะนำของเจ้าของร้าน -- แก้เฉพาะจุดที่ขอ คงส่วนที่เหลือไว้ตามเดิมถ้าเป็นไปได้ และยังคงต้องมีบรรทัดบรรยากาศ/อารมณ์นำหน้าช็อตต่างๆ เหมือนเดิม",
              ]
            : []),
        ].join("\n"),
      },
      {
        role: "user",
        content: isRevision
          ? [
              `Original request: ${input.question}`,
              "",
              "Storyboard เดิม:",
              input.previousStoryboard,
              "",
              "คำแนะนำแก้ไขจากเจ้าของร้าน:",
              input.revisionFeedback,
            ].join("\n")
          : input.question,
      },
    ],
  });

  const storyboard = completion.content?.trim();

  if (!storyboard) {
    throw new Error("AI did not return a storyboard");
  }

  return storyboard;
}

/**
 * Rewrites the Thai storyboard into one concise English Veo prompt --
 * same "dedicated rewrite pass through a stronger model" convention as
 * image-creator.ts's enhanceImagePromptForPoster. Veo's own prompt field
 * caps at 480 input tokens (confirmed via `models.list`, 2026-08-15), so
 * this can't just forward the human-readable storyboard as-is.
 *
 * Explicitly directs audio (2026-08-16 fix): the first real Veo test
 * generated a genuine, non-silent audio track (confirmed via ffprobe/
 * ffmpeg volumedetect) even though nothing in this prompt ever asked for
 * one -- Veo 3.1 generates native audio unprompted, inferring something
 * generic/unguided from the visual scene. Directing it explicitly (music
 * or ambient, tied to the storyboard's own mood line) replaces that
 * unguided default with something actually designed for the clip.
 * Dialogue/voiceover is explicitly excluded, same "never invent product
 * details" principle extended to audio -- the model has no reliable way
 * to know this product's real claims, so spoken audio risks inventing
 * false statements about it that music/ambience can't.
 */
async function enhanceVideoPrompt(input: {
  tenantId: number;
  question: string;
  storyboard: string;
}): Promise<string> {
  const enhancerCompletion = await routeChatCompletion({
    tenantId: input.tenantId,
    departmentKey: "krobstudio",
    employeeKey: "krobstudio_video_plan",
    model: VIDEO_PROMPT_ENHANCER_MODEL,
    temperature: 0.6,
    messages: [
      {
        role: "system",
        content: [
          "You are an expert AI video prompt engineer for a short-form social media product video generator (Veo, which generates native audio from the prompt).",
          "You receive a Thai shot-list/storyboard plan (its first line states the clip's overall mood/atmosphere) and rewrite it into ONE concise English prompt describing subject, scene, action, camera direction, motion, lighting, mood, pacing, and audio for a single short continuous clip.",
          "Rules:",
          "- Keep it under 350 words -- the target model has a hard input limit.",
          "- Describe one continuous shot/scene, not a multi-shot edit -- this call generates a single unbroken clip, so pick the storyboard's strongest opening moment/hook and describe that scene in full detail rather than trying to cram every shot in.",
          "- Always explicitly describe the audio -- either soft background music matching the storyboard's stated mood (describe its style/energy), or simple ambient sound appropriate to the setting (e.g. quiet room tone for a plain studio background). Never leave audio undescribed: the model will otherwise generate unguided, generic sound instead of something designed for the clip.",
          "- Never describe dialogue, voiceover, or any spoken words -- the model has no reliable way to know this product's real claims/details, so spoken audio risks inventing false statements about it. Music and ambient sound only, never speech.",
          "- Never invent product details, price, or branding not present in the brief below.",
          "- Never mention any AI model or provider name.",
          "- Respond with only the rewritten prompt itself, in English, no preamble.",
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          `Original request: ${input.question}`,
          "",
          "Storyboard plan to rewrite into one video-generation prompt:",
          input.storyboard,
        ].join("\n"),
      },
    ],
  });

  return enhancerCompletion.content?.trim() || input.question;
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

  // Video is handled entirely in its own branch, before the generic
  // credit-deduction block below (which now only ever runs for image
  // mode) -- video's own credit deduction has to sit right before the
  // Veo call specifically, not at the top of the request, so the
  // script-review path (below) can iterate the plan for free without
  // touching credits at all.
  if (mode === "video") {
    const reviewScript = body.reviewScript === true;
    const approvedStoryboard = parseOptionalTrimmedString(
      body.approvedStoryboard,
    );
    const previousStoryboard = parseOptionalTrimmedString(
      body.previousStoryboard,
    );
    const revisionFeedback = parseOptionalTrimmedString(
      body.revisionFeedback,
    );

    // Script-review path: reviewing/revising a plan the seller hasn't
    // approved yet. Free -- LLM-only, no credits touched, no Veo call
    // reachable from this branch -- callable as many times as the seller
    // wants to iterate before committing to a real (paid) generation.
    if (reviewScript && !approvedStoryboard) {
      try {
        const storyboard = await generateVideoStoryboard({
          tenantId,
          question,
          previousStoryboard,
          revisionFeedback,
        });

        await appendMessageLog({
          sessionId,
          tenantTextId: tenant.tenant_id,
          question,
          answer: storyboard,
          metadata: {
            type: "krobstudio_video_script_review",
            revised: Boolean(revisionFeedback),
          },
        });

        return NextResponse.json({
          sessionId,
          question,
          answer: storyboard,
          asset: null,
          needsReview: true,
          insufficientCredits: false,
          creditsDeducted: 0,
          historyCount: history.length,
          processingTimeMs: Date.now() - startedAt,
        });
      } catch (error) {
        console.error("KrobStudio video script review failed:", error);

        const failureAnswer =
          "ขออภัยค่ะ วางแผนสคริปต์ไม่สำเร็จ ลองใหม่อีกครั้งได้เลยค่ะ";

        await appendMessageLog({
          sessionId,
          tenantTextId: tenant.tenant_id,
          question,
          answer: failureAnswer,
          metadata: {
            type: "krobstudio_generation_failed",
            mode,
            error: error instanceof Error ? error.message : "Unknown error",
            creditsRefunded: 0,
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

    // Commit-to-generate path: review is off (approvedStoryboard/
    // reviewScript both absent, same request shape as before this
    // feature existed), or the seller approved a reviewed script.
    // Rejected before any credit is touched -- see VEO_ENABLED_DURATIONS'
    // own comment on why 15/30 aren't real yet despite being
    // priced/selectable in the wizard's UI.
    if (!VEO_ENABLED_DURATIONS.includes(videoDuration)) {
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

    const creditCost = VIDEO_GENERATION_CREDIT_COST[videoDuration];

    // One id per generation attempt -- ties this charge to its refund (if
    // the Veo call below fails) in the credit_transactions ledger, and
    // makes each half individually idempotent (retrying with the same
    // suffix can never double-charge/double-refund, see
    // DuplicateCreditTransactionError). Not a persisted job id -- no
    // generation-job table exists yet (deferred to a separate follow-up,
    // Owner decision 2026-08-19); this is a request-scoped correlation id
    // only.
    const generationAttemptId = randomUUID();

    // Credits are checked/deducted BEFORE the Veo call, and never after --
    // an Owner who can't afford the generation must never be charged for
    // one that was attempted anyway. This is now the ONLY point in the
    // video flow that touches credits -- the script-review path above
    // never reaches here at all.
    const creditsGranted = await deductCredits(
      tenantId,
      creditCost,
      "studio_video",
      null,
      {
        reason: `KrobStudio video generation (${videoDuration}s)`,
        idempotencyKey: `${generationAttemptId}:charge`,
      },
    );

    if (!creditsGranted) {
      const insufficientAnswer = `เครดิตไม่พอสำหรับสร้างวิดีโอนี้ค่ะ (ต้องใช้ ${creditCost} เครดิต) กรุณาเติมเครดิตก่อนนะคะ`;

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

    // Plan-then-generate, same two-step shape as the image path's own
    // enhance-then-generate (image-creator.ts's enhanceImagePromptForPoster
    // -> client.images.generate). If a script was already approved
    // (reviewScript flow), that text is reused as-is instead of planning
    // again -- the seller already saw and approved exactly this storyboard.
    // Kept as a separate branch from the image path below rather than
    // routing through video-creator.ts's runVideoCreator, which requires a
    // full Marketing Workflow context (managerAnalysis/strategyBrief/
    // contentWriterOutput) KrobStudio doesn't have -- same reasoning as why
    // the image path calls generateAndReviewImageAsset directly instead of
    // runImageCreator.
    try {
      const storyboard =
        approvedStoryboard ??
        (await generateVideoStoryboard({ tenantId, question }));

      const videoPrompt = await enhanceVideoPrompt({
        tenantId,
        question,
        storyboard,
      });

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
          fromApprovedScript: Boolean(approvedStoryboard),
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
      // Policy A (Owner decision, 2026-08-19): the Veo call threw --
      // full refund, no partial/provider-accepted-vs-not distinction
      // (that would need real job state this pass deliberately doesn't
      // build). Tagged 'generation_refund' now, not 'manual_adjustment'
      // -- see credit_transactions.type's own comment for why that
      // distinction matters for the ledger's audit trail.
      await addCredits(tenantId, creditCost, "generation_refund", {
        reason: `KrobStudio video generation failed: ${error instanceof Error ? error.message : String(error)}`,
        idempotencyKey: `${generationAttemptId}:refund`,
      });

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

  const creditCost = IMAGE_GENERATION_CREDIT_COST;
  const creditType = "studio_image";
  // See the video branch's own comment on generationAttemptId -- same
  // request-scoped charge/refund correlation id, no job table yet.
  const generationAttemptId = randomUUID();

  // Credits are checked/deducted BEFORE the AI call, and never after --
  // an Owner who can't afford the generation must never be charged for one
  // that was attempted anyway.
  const creditsGranted = await deductCredits(
    tenantId,
    creditCost,
    creditType,
    null,
    {
      reason: "KrobStudio image generation",
      idempotencyKey: `${generationAttemptId}:charge`,
    },
  );

  if (!creditsGranted) {
    const insufficientAnswer = `เครดิตไม่พอสำหรับสร้างภาพนี้ค่ะ (ต้องใช้ ${creditCost} เครดิต) กรุณาเติมเครดิตก่อนนะคะ`;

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
    // already incurred either way. Policy A (Owner decision, 2026-08-19)
    // -- see the video branch's own comment on generation_refund/
    // generationAttemptId.
    await addCredits(tenantId, creditCost, "generation_refund", {
      reason: `KrobStudio image generation failed: ${error instanceof Error ? error.message : String(error)}`,
      idempotencyKey: `${generationAttemptId}:refund`,
    });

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
