import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { addCredits, deductCredits } from "@/lib/credits";
import { db } from "@/lib/db";
import { fitAudioToDuration, generateNarration, muxAudioOntoVideo } from "@/lib/gemini-tts";
import { generateStoryVideoFile } from "@/lib/kling-video-creator";
import { readMediaFileFromUrl, saveMediaFile } from "@/lib/media-storage";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";
import {
  buildStoryPrompt,
  generateStoryboard,
  getStoryNegativePrompt,
  MAX_STORY_CHARACTERS,
  type StoryboardOutput,
  type StoryCharacter,
} from "@/lib/story-creator";
import { STORY_GENERATION_CREDIT_COST } from "@/lib/studio-generation-costs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Own channel, distinct from krobstudio/chat/route.ts's "krobstudio"
// channel -- Story mode is a wizard, not a chat thread, but still logs to
// message_logs for the same audit-trail consistency every other
// generation path in this app gets. No history is loaded back (unlike
// the chat route) since a story generation doesn't need prior turns as
// context -- each one is a fresh request.
const KROBSTUDIO_USER_ID = "krobstudio-owner";
const STORY_CHANNEL = "krobstudio-story";
const MAX_PROMPT_LENGTH = 2000;

// Real cost ~$1.27/generation (9 units x $0.14/unit Kling list price,
// negligible GPT+TTS) -- see this feature's own cost-estimate plan,
// 2026-08-17. ~1.9x markup, consistent with the existing video/image
// features' margin. Value itself lives in studio-generation-costs.ts now.

// Only 15s tested end-to-end -- Kling's own docs claim 3-15s, but nothing
// shorter than 15 has been verified against this app's actual prompt/
// Elements/mux pipeline.
const STORY_DURATION_SECONDS = 15;

type StoryRequestBody = {
  tenantId?: unknown;
  sessionId?: unknown;
  storyPrompt?: unknown;
  characterIds?: unknown;
  voice?: unknown;
  reviewScript?: unknown;
  approvedStoryboard?: unknown;
  previousStoryboard?: unknown;
  revisionFeedback?: unknown;
};

type StudioCharacterRow = {
  id: string;
  name: string;
  description: string | null;
  character_sheet_url: string | null;
};

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim();

    if (!/^\d+$/.test(normalized)) {
      return null;
    }

    const parsed = Number(normalized);

    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  return null;
}

function parseOptionalTrimmedString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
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

function parseStoryboardInput(value: unknown): StoryboardOutput | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }

  const candidate = value as Record<string, unknown>;

  if (
    typeof candidate.moodNote !== "string" ||
    !Array.isArray(candidate.beats) ||
    typeof candidate.narrationTextThai !== "string"
  ) {
    return null;
  }

  return candidate as unknown as StoryboardOutput;
}

async function resolveStorySession(
  requestedSessionId: string | null,
  tenantTextId: string,
): Promise<string> {
  if (requestedSessionId) {
    const existing = await db.query<{ session_id: string }>(
      `
        SELECT session_id FROM sessions
        WHERE session_id = $1::uuid AND tenant_id = $2 AND user_id = $3
          AND channel = $4 AND status = 'active'
        LIMIT 1;
      `,
      [requestedSessionId, tenantTextId, KROBSTUDIO_USER_ID, STORY_CHANNEL],
    );

    if (existing.rows[0]) {
      return requestedSessionId;
    }
  }

  const newSessionId = randomUUID();

  await db.query(
    `
      INSERT INTO sessions (
        session_id, user_id, channel, status, memory, context,
        tenant_id, created_at, updated_at, last_activity
      )
      VALUES ($1::uuid, $2, $3, 'active', '{}'::jsonb, '{}'::jsonb, $4, NOW(), NOW(), NOW());
    `,
    [newSessionId, KROBSTUDIO_USER_ID, STORY_CHANNEL, tenantTextId],
  );

  return newSessionId;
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
      STORY_CHANNEL,
      input.question,
      input.answer,
      input.tenantTextId,
      JSON.stringify(input.metadata),
    ],
  );
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();

  let body: StoryRequestBody;

  try {
    body = (await request.json()) as StoryRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body", message: "Request body must be valid JSON" },
      { status: 400 },
    );
  }

  const storyPrompt =
    typeof body.storyPrompt === "string" ? body.storyPrompt.trim() : "";

  if (!storyPrompt) {
    return NextResponse.json(
      { error: "Validation error", message: "storyPrompt is required" },
      { status: 400 },
    );
  }

  if (storyPrompt.length > MAX_PROMPT_LENGTH) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `storyPrompt must not exceed ${MAX_PROMPT_LENGTH} characters`,
      },
      { status: 400 },
    );
  }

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

  const tenantResult = await db.query<{ id: string; tenant_id: string; status: string }>(
    `SELECT id, tenant_id, status FROM tenants WHERE id = $1 LIMIT 1;`,
    [tenantId],
  );

  const tenant = tenantResult.rows[0];

  if (!tenant || tenant.status !== "active") {
    return NextResponse.json(
      { error: "Tenant not found", message: "Active tenant could not be found" },
      { status: 404 },
    );
  }

  const requestedSessionId = normalizeSessionId(body.sessionId);
  const sessionId = await resolveStorySession(requestedSessionId, tenant.tenant_id);

  const characterIds = Array.isArray(body.characterIds)
    ? body.characterIds
        .map((id) => parsePositiveInteger(id))
        .filter((id): id is number => id !== null)
    : [];

  if (characterIds.length === 0) {
    return NextResponse.json(
      { error: "Validation error", message: "at least one characterId is required" },
      { status: 400 },
    );
  }

  if (characterIds.length > MAX_STORY_CHARACTERS) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `รองรับสูงสุด ${MAX_STORY_CHARACTERS} ตัวละครต่อเรื่องในตอนนี้ค่ะ`,
      },
      { status: 400 },
    );
  }

  const characterRows = await db.query<StudioCharacterRow>(
    `
      SELECT id, name, description, character_sheet_url
      FROM studio_characters
      WHERE id = ANY($1::bigint[]) AND tenant_id = $2;
    `,
    [characterIds, tenantId],
  );

  if (characterRows.rows.length !== characterIds.length) {
    return NextResponse.json(
      { error: "Validation error", message: "ไม่พบตัวละครบางตัว" },
      { status: 400 },
    );
  }

  const missingSheet = characterRows.rows.find(
    (row) => !row.character_sheet_url,
  );

  if (missingSheet) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `ตัวละคร "${missingSheet.name}" ยังไม่มีชีทตัวละคร กรุณาสร้างชีทก่อนใช้ในเรื่องราว`,
      },
      { status: 400 },
    );
  }

  // Preserve the order characterIds was given in -- this order determines
  // @Element1/@Element2 mapping, and the array from the SQL ANY() query
  // has no guaranteed order.
  const orderedCharacterRows = characterIds.map(
    (id) => characterRows.rows.find((row) => Number(row.id) === id)!,
  );

  const characters: StoryCharacter[] = orderedCharacterRows.map((row) => ({
    name: row.name,
    description: row.description ?? row.name,
  }));

  const reviewScript = body.reviewScript === true;
  const approvedStoryboard = parseStoryboardInput(body.approvedStoryboard);
  const previousStoryboard = parseStoryboardInput(body.previousStoryboard);
  const revisionFeedback = parseOptionalTrimmedString(body.revisionFeedback);

  // Script-review path: free, LLM-only, no Kling call reachable from
  // here -- same "iterate the plan for free before committing credits"
  // rule as the single-subject video path (krobstudio/chat/route.ts).
  if (reviewScript && !approvedStoryboard) {
    try {
      const storyboard = await generateStoryboard({
        tenantId,
        storyPrompt,
        characters,
        durationSeconds: STORY_DURATION_SECONDS,
        previousStoryboard,
        revisionFeedback,
      });

      await appendMessageLog({
        sessionId,
        tenantTextId: tenant.tenant_id,
        question: storyPrompt,
        answer: storyboard.narrationTextThai,
        metadata: {
          type: "krobstudio_story_script_review",
          revised: Boolean(revisionFeedback),
          beatCount: storyboard.beats.length,
        },
      });

      return NextResponse.json({
        sessionId,
        storyboard,
        asset: null,
        needsReview: true,
        insufficientCredits: false,
        creditsDeducted: 0,
        processingTimeMs: Date.now() - startedAt,
      });
    } catch (error) {
      console.error("krobstudio story: script review failed", error);

      return NextResponse.json(
        {
          sessionId,
          storyboard: null,
          asset: null,
          insufficientCredits: false,
          creditsDeducted: 0,
          error: "วางแผนสคริปต์ไม่สำเร็จ",
          processingTimeMs: Date.now() - startedAt,
        },
        { status: 502 },
      );
    }
  }

  // Commit-to-generate path. See krobstudio/chat/route.ts's own comment
  // on generationAttemptId -- same request-scoped charge/refund
  // correlation id, no generation-job table yet (deferred, Owner decision
  // 2026-08-19).
  const generationAttemptId = randomUUID();

  const creditsGranted = await deductCredits(
    tenantId,
    STORY_GENERATION_CREDIT_COST,
    "studio_story",
    null,
    {
      reason: "KrobStudio story video generation",
      idempotencyKey: `${generationAttemptId}:charge`,
    },
  );

  if (!creditsGranted) {
    return NextResponse.json({
      sessionId,
      storyboard: null,
      asset: null,
      insufficientCredits: true,
      creditsDeducted: 0,
      error: `เครดิตไม่พอสำหรับสร้างวิดีโอเรื่องราวนี้ค่ะ (ต้องใช้ ${STORY_GENERATION_CREDIT_COST} เครดิต)`,
      processingTimeMs: Date.now() - startedAt,
    });
  }

  const tempFiles: string[] = [];

  try {
    const storyboard =
      approvedStoryboard ??
      (await generateStoryboard({
        tenantId,
        storyPrompt,
        characters,
        durationSeconds: STORY_DURATION_SECONDS,
      }));

    const klingPrompt = buildStoryPrompt(storyboard, characters);

    // character_sheet_url is stored relative (e.g. "/media/...") by
    // saveMediaFile -- fine for our own <img>/<video> tags, which resolve
    // it against the browser's current origin, but Kling's API is a
    // remote third-party service that fetches frontal_image_url itself
    // and has no origin to resolve a relative path against. Must be
    // absolute. Confirmed live (2026-08-16): sending a relative path here
    // did NOT error -- Kling just silently ignored the element and
    // rendered a generic scene with no character resemblance at all, the
    // worst kind of failure for this reverse-engineered API to produce
    // since nothing in the response flags it. See getAppUrl's own header
    // comment for why request.url can't be used directly in prod.
    const appUrl = getAppUrl(request);

    // Reverse-engineered API (see kling-video-creator.ts's own header
    // comment) -- this is the single most likely point of silent
    // breakage in this whole feature, so its own error is never allowed
    // to blend into a generic catch-all below without first being logged
    // with full context.
    const videoResult = await generateStoryVideoFile({
      prompt: klingPrompt,
      negativePrompt: getStoryNegativePrompt(),
      durationSeconds: STORY_DURATION_SECONDS,
      elementImageUrls: orderedCharacterRows.map(
        (row) => `${appUrl}${row.character_sheet_url as string}`,
      ),
      mediaSubdirectory: `krobstudio/${tenantId}`,
      filename: "story-video-silent.mp4",
    }).catch((error) => {
      console.error(
        "krobstudio story: Kling generation failed",
        JSON.stringify({ tenantId, klingPrompt, error: String(error) }),
      );
      throw error;
    });

    const narrationInstruction = [
      "Narrate this Thai story like a warm, energetic childrens-storybook narrator, matching the pacing and mood of the story:",
      storyboard.narrationTextThai,
    ].join(" ");

    const narration = await generateNarration({
      text: narrationInstruction,
      voice: typeof body.voice === "string" && body.voice === "Puck" ? "Puck" : "Kore",
    });

    const fittedAudio = await fitAudioToDuration(
      narration.wav,
      narration.durationSeconds,
      videoResult.durationSeconds,
    );

    const silentVideoFile = await readMediaFileFromUrl(videoResult.url);

    if (!silentVideoFile) {
      throw new Error("Could not read back the generated silent video file");
    }

    const videoTempPath = path.join(tmpdir(), `story-video-${randomUUID()}.mp4`);
    const outputTempPath = path.join(tmpdir(), `story-final-${randomUUID()}.mp4`);
    tempFiles.push(videoTempPath, outputTempPath);

    await writeFile(videoTempPath, silentVideoFile.data);
    await muxAudioOntoVideo(videoTempPath, fittedAudio, outputTempPath);

    const muxedBuffer = await readFile(outputTempPath);

    const saved = await saveMediaFile({
      subdirectory: `krobstudio/${tenantId}`,
      filename: "story-video.mp4",
      data: muxedBuffer,
    });

    const assetInsert = await db.query<{ id: string; file_url: string }>(
      `
        INSERT INTO studio_assets (
          tenant_id, type, file_url, source, prompt_used, created_by_session_id
        )
        VALUES ($1, 'video', $2, 'chat', $3, $4::uuid)
        RETURNING id, file_url;
      `,
      [tenantId, saved.url, storyPrompt, sessionId],
    );

    const assetRow = assetInsert.rows[0];

    await appendMessageLog({
      sessionId,
      tenantTextId: tenant.tenant_id,
      question: storyPrompt,
      answer: storyboard.narrationTextThai,
      metadata: {
        type: "krobstudio_story",
        asset: { id: Number(assetRow.id), type: "video", fileUrl: assetRow.file_url },
        characterIds,
        beatCount: storyboard.beats.length,
        creditsDeducted: STORY_GENERATION_CREDIT_COST,
      },
    });

    return NextResponse.json({
      sessionId,
      storyboard,
      asset: { id: Number(assetRow.id), type: "video", fileUrl: assetRow.file_url },
      insufficientCredits: false,
      creditsDeducted: STORY_GENERATION_CREDIT_COST,
      processingTimeMs: Date.now() - startedAt,
    });
  } catch (error) {
    // Policy A (Owner decision, 2026-08-19) -- full refund on failure,
    // tagged 'generation_refund' now instead of 'manual_adjustment'.
    await addCredits(tenantId, STORY_GENERATION_CREDIT_COST, "generation_refund", {
      reason: `KrobStudio story generation failed: ${error instanceof Error ? error.message : String(error)}`,
      idempotencyKey: `${generationAttemptId}:refund`,
    });

    console.error("krobstudio story: generation failed", error);

    await appendMessageLog({
      sessionId,
      tenantTextId: tenant.tenant_id,
      question: storyPrompt,
      answer: "สร้างวิดีโอเรื่องราวไม่สำเร็จ ระบบคืนเครดิตให้แล้ว",
      metadata: {
        type: "krobstudio_generation_failed",
        error: error instanceof Error ? error.message : "Unknown error",
        creditsRefunded: STORY_GENERATION_CREDIT_COST,
      },
    });

    return NextResponse.json(
      {
        sessionId,
        storyboard: null,
        asset: null,
        insufficientCredits: false,
        creditsDeducted: 0,
        error: "สร้างวิดีโอเรื่องราวไม่สำเร็จ ระบบคืนเครดิตให้แล้ว ลองใหม่อีกครั้งได้เลยค่ะ",
        processingTimeMs: Date.now() - startedAt,
      },
      { status: 502 },
    );
  } finally {
    await Promise.all(tempFiles.map((file) => unlink(file).catch(() => undefined)));
  }
}
