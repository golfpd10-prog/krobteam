import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { getCurrentUser } from "@/lib/auth-session";
import { db } from "@/lib/db";
import { convertImageToJpeg } from "@/lib/image-convert";
import { hashIdempotencyPayload, isUniqueViolationOn } from "@/lib/idempotency";
import { saveMediaFile } from "@/lib/media-storage";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";
import { describePublishError, publishToChannel } from "@/lib/publishing-job";
import { decryptToken } from "@/lib/token-encryption";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Real seller video sizes (modern phone/camera footage), not just a short
// App-Review demo clip -- raised from 50MB, 2026-09-03. Chosen against
// each channel's own real ceiling, not a guess: Facebook Graph API's
// direct (non-resumable) multipart /videos upload supports up to ~1GB;
// Instagram's Reels video_url spec caps at 300MB (developers.facebook.com/
// docs/instagram-platform/.../reference/ig-user/media/); TikTok's Content
// Posting API supports up to 4GB via proper FILE_UPLOAD chunking
// (TIKTOK_MAX_VIDEO_SIZE_BYTES, tiktok-content.ts -- chunking only
// implemented as of this change, previously silently assumed single-chunk
// only). 200MB clears all three with real margin, so this is Owner
// product judgement (how big a file to accept at all), not a
// platform-imposed ceiling. Must stay below next.config.ts's
// proxyClientMaxBodySize or every upload above this line 500s with an
// opaque "Failed to parse body as FormData" instead of this route's own
// clean 400 below -- see that config's own comment for the incident that
// surfaced this (any file above the OLD 10MB default silently truncated
// before this check ever ran).
const MAX_FILE_SIZE = 200 * 1024 * 1024;

const IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

const VIDEO_MIME_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

type SocialAccountRow = {
  id: string;
  tenant_id: string;
  platform: "facebook" | "instagram" | "tiktok";
  page_id: string;
  page_name: string;
  access_token_ciphertext: string;
  access_token_iv: string;
  status: "active" | "expiring_soon" | "inactive";
  expires_at: string | null;
};

// One entry per requested socialAccountId, whether or not it turned into
// a real publishing_jobs row -- an unknown/cross-tenant id still needs to
// be reported back to the caller as a failed "job" rather than silently
// dropped or blocking the accounts that ARE valid (see this route's
// multi-channel fan-out comment below).
type JobResult = {
  socialAccountId: number;
  jobId: number | null;
  platform: "facebook" | "instagram" | "tiktok" | null;
  pageName: string | null;
  status: "posted" | "failed" | "processing";
  externalPostId?: string;
  error?: string;
};

type ReplayJobRow = {
  id: string;
  social_account_id: string;
  status: "pending" | "retrying" | "posted" | "failed" | "processing";
  facebook_post_id: string | null;
  error_message: string | null;
  platform: "facebook" | "instagram" | "tiktok";
  page_name: string;
};

// A resubmission with a key+hash that match a prior request never re-runs
// the fan-out (never re-posts to Facebook/Instagram) -- it just re-reads
// and returns that prior request's own result, exactly as if the first
// response had simply arrived twice.
async function buildReplayResponse(postGroupId: number) {
  const groupResult = await db.query<{ media_url: string }>(
    `SELECT media_url FROM post_groups WHERE id = $1;`,
    [postGroupId],
  );

  const jobsResult = await db.query<ReplayJobRow>(
    `
      SELECT pj.id, pj.social_account_id, pj.status, pj.facebook_post_id,
             pj.error_message, sa.platform, sa.page_name
      FROM publishing_jobs pj
      JOIN social_accounts sa ON sa.id = pj.social_account_id
      WHERE pj.post_group_id = $1;
    `,
    [postGroupId],
  );

  return {
    postGroupId,
    mediaUrl: groupResult.rows[0]?.media_url ?? null,
    // 2026-08-20 corrective audit fix: unlike the synchronous fan-out
    // path below (which used to only ever report "posted" or "failed" --
    // now also "processing" for TikTok, see publishToAccount's own
    // comment), a REPLAY can observe a job mid-flight for a reason that
    // still has nothing to do with TikTok processing -- e.g. a crash
    // orphaned it at 'pending', or a concurrent retry has it at
    // 'retrying'. Previously this collapsed anything non-'posted' into
    // "failed", which would show a Retry button for a job that was never
    // actually attempted or is already being retried right now.
    // "in_progress" is that client-facing label, distinct from both --
    // and distinct from "processing" too: "in_progress" means we
    // genuinely don't know what's happening (no retry button, ambiguous),
    // "processing" means we know the TikTok upload succeeded and TikTok
    // itself is still working on it (also no retry button, but a
    // different, more specific message -- see StudioPostTab.tsx's
    // rendering for both).
    jobs: jobsResult.rows.map((row) => ({
      socialAccountId: Number(row.social_account_id),
      jobId: Number(row.id),
      platform: row.platform,
      pageName: row.page_name,
      status:
        row.status === "posted"
          ? ("posted" as const)
          : row.status === "failed"
            ? ("failed" as const)
            : row.status === "processing"
              ? ("processing" as const)
              : ("in_progress" as const),
      externalPostId: row.facebook_post_id ?? undefined,
      error: row.error_message ?? undefined,
    })),
    replayed: true,
  };
}

function parsePositiveIntegerList(values: FormDataEntryValue[]): number[] {
  const ids: number[] = [];
  // 2026-08-21 corrective audit: deduplicated here, at the one place
  // every caller of this function already goes through, rather than
  // leaving it to whoever consumes the list -- a repeated id (a client
  // bug, or a checkbox handler firing twice) must produce exactly one
  // job per account, never two, and must not appear twice in the
  // unknown-id failure list either.
  const seen = new Set<number>();

  for (const value of values) {
    const parsed = Number(value);

    if (Number.isInteger(parsed) && parsed > 0 && !seen.has(parsed)) {
      seen.add(parsed);
      ids.push(parsed);
    }
  }

  return ids;
}

type PreparePostGroupResult =
  | {
      kind: "created";
      postGroupId: number;
      jobIdByAccountId: Map<number, number>;
    }
  | { kind: "replay"; postGroupId: number }
  | { kind: "conflict" };

// 2026-08-21 corrective audit: the post_groups row and every one of its
// publishing_jobs rows are now created inside ONE explicit transaction on
// a SINGLE checked-out client -- previously each INSERT was its own
// auto-committed statement (db.query() against the pool has no implicit
// transaction), so a crash between the group insert and the per-account
// job inserts could leave an empty group, or a group missing some
// accounts' jobs, permanently claiming its idempotency key with no way
// to ever complete or resubmit that exact payload.
//
// Deliberately stops here -- the external provider call happens AFTER
// this function returns and the transaction has already committed (see
// the caller below). Holding a transaction open across an outbound
// Facebook/Instagram API call would mean a slow/hanging provider request
// holds a Postgres connection (and its row locks) the entire time, which
// is a far worse operational risk than the narrow database-preparation
// gap this closes.
async function preparePostGroupAndJobs(params: {
  tenantId: string;
  caption: string;
  mediaUrl: string;
  mediaType: "image" | "video";
  userId: number;
  studioAssetId: number | null;
  idempotencyKey: string | null;
  payloadHash: string | null;
  accounts: SocialAccountRow[];
}): Promise<PreparePostGroupResult> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    let postGroupId: number;

    try {
      const groupResult = await client.query<{ id: string }>(
        `
          INSERT INTO post_groups (
            tenant_id, caption, media_url, media_type, created_by,
            studio_asset_id, idempotency_key, payload_hash
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          RETURNING id;
        `,
        [
          params.tenantId,
          params.caption || null,
          params.mediaUrl,
          params.mediaType,
          params.userId,
          params.studioAssetId,
          params.idempotencyKey,
          params.payloadHash,
        ],
      );

      postGroupId = Number(groupResult.rows[0].id);
    } catch (insertError) {
      // Two simultaneous requests with the identical idempotency key: the
      // loser's INSERT hits UNIQUE(tenant_id, idempotency_key) instead of
      // racing to create a second post_groups row. Postgres's own
      // row/constraint locking is what actually prevents the duplicate --
      // this catch only decides how to respond once that's already true.
      // ROLLBACK first (a failed statement aborts the transaction; any
      // further statement on this client would error until it's rolled
      // back), THEN read the winning row on this SAME client -- we never
      // touch/delete/recreate whatever the winner already committed.
      await client.query("ROLLBACK");

      if (
        params.idempotencyKey &&
        isUniqueViolationOn(
          insertError,
          "post_groups_tenant_idempotency_key_unique",
        )
      ) {
        const existingGroup = await client.query<{
          id: string;
          payload_hash: string | null;
        }>(
          `SELECT id, payload_hash FROM post_groups WHERE tenant_id = $1 AND idempotency_key = $2;`,
          [params.tenantId, params.idempotencyKey],
        );

        const existing = existingGroup.rows[0];

        if (existing && existing.payload_hash === params.payloadHash) {
          return { kind: "replay", postGroupId: Number(existing.id) };
        }

        return { kind: "conflict" };
      }

      throw insertError;
    }

    // Every selected account becomes its own publishing_jobs row, status
    // 'pending' -- all within the same still-open transaction as the
    // group insert above, so a failure partway through (a bad FK, a
    // dropped connection) rolls back the group too instead of leaving it
    // orphaned with only some of its channels represented.
    const jobIdByAccountId = new Map<number, number>();

    for (const account of params.accounts) {
      const jobInsert = await client.query<{ id: string }>(
        `
          INSERT INTO publishing_jobs (
            tenant_id, social_account_id, post_group_id, caption, media_url,
            media_type, status, created_by
          )
          VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7)
          RETURNING id;
        `,
        [
          params.tenantId,
          account.id,
          postGroupId,
          params.caption || null,
          params.mediaUrl,
          params.mediaType,
          params.userId,
        ],
      );

      jobIdByAccountId.set(Number(account.id), Number(jobInsert.rows[0].id));
    }

    // Defense-in-depth, not the primary guarantee -- params.accounts is
    // already deduplicated (foundAccounts is derived from a WHERE id =
    // ANY($1) query, which can't return the same row twice regardless of
    // duplicate ids in the input array), and any single INSERT failure
    // above already throws and rolls back everything via the outer
    // catch. This just makes the "one job per account, no exceptions"
    // invariant an explicit, checked fact rather than an implicit one.
    if (jobIdByAccountId.size !== params.accounts.length) {
      throw new Error(
        `publishing_jobs row count (${jobIdByAccountId.size}) did not match account count (${params.accounts.length}) -- rolling back`,
      );
    }

    await client.query("COMMIT");

    return { kind: "created", postGroupId, jobIdByAccountId };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();

    // Multi-channel (2026-08-19): the client repeats the same field name
    // once per selected account (formData.append("socialAccountIds", id)
    // per checkbox) -- formData.getAll() collects every occurrence.
    // Falls back to the older singular "socialAccountId" field so any
    // stale client build still works during rollout.
    const rawIds = formData.getAll("socialAccountIds");
    const socialAccountIds =
      rawIds.length > 0
        ? parsePositiveIntegerList(rawIds)
        : parsePositiveIntegerList(formData.getAll("socialAccountId"));

    if (socialAccountIds.length === 0) {
      return NextResponse.json(
        { error: "ต้องเลือกอย่างน้อย 1 บัญชีที่เชื่อมต่อไว้" },
        { status: 400 },
      );
    }

    const accountsResult = await db.query<SocialAccountRow>(
      `
        SELECT
          id, tenant_id, platform, page_id, page_name,
          access_token_ciphertext, access_token_iv,
          status, expires_at
        FROM social_accounts
        WHERE id = ANY($1::bigint[]);
      `,
      [socialAccountIds],
    );

    const accountById = new Map(
      accountsResult.rows.map((row) => [Number(row.id), row]),
    );

    const foundAccounts = accountsResult.rows;

    if (foundAccounts.length === 0) {
      return NextResponse.json(
        { error: "ไม่พบบัญชีที่เชื่อมต่อไว้" },
        { status: 404 },
      );
    }

    // Every selected account must belong to the same tenant -- the
    // request has no other way to pick a tenant, and a mixed batch would
    // mean either a client bug or someone probing another tenant's
    // account ids.
    const tenantIds = new Set(
      foundAccounts.map((row) => Number(row.tenant_id)),
    );

    if (tenantIds.size > 1) {
      return NextResponse.json(
        { error: "บัญชีที่เลือกต้องอยู่ในองค์กรเดียวกัน" },
        { status: 400 },
      );
    }

    const tenantId = foundAccounts[0].tenant_id;

    try {
      await assertTenantAccessible(Number(tenantId));
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        return NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        );
      }

      throw scopeError;
    }

    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const fileEntry = formData.get("file");

    if (!(fileEntry instanceof File)) {
      return NextResponse.json(
        { error: "กรุณาเลือกไฟล์รูปหรือวิดีโอ" },
        { status: 400 },
      );
    }

    if (fileEntry.size === 0) {
      return NextResponse.json({ error: "ไฟล์ไม่มีข้อมูล" }, { status: 400 });
    }

    if (fileEntry.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: "File size must not exceed 200 MB" },
        { status: 400 },
      );
    }

    const mimeType = fileEntry.type;
    const isImage = IMAGE_MIME_TYPES.has(mimeType);
    const isVideo = VIDEO_MIME_TYPES.has(mimeType);

    if (!isImage && !isVideo) {
      return NextResponse.json(
        {
          error:
            "Only image (jpg/png/gif/webp) or video (mp4/mov/webm) files are supported",
        },
        { status: 400 },
      );
    }

    // TikTok Content Posting is video.upload scope only in this phase --
    // no image-post capability exists on TikTok's Content Posting API at
    // all, so a selected TikTok account with an image file is rejected up
    // front rather than silently failing at the provider call.
    if (isImage && foundAccounts.some((row) => row.platform === "tiktok")) {
      return NextResponse.json(
        { error: "TikTok only supports video posts, not images" },
        { status: 400 },
      );
    }

    const captionEntry = formData.get("caption");
    const caption =
      typeof captionEntry === "string" ? captionEntry.trim() : "";

    // Set only when this post came from the library picker (not an
    // ad-hoc upload posted directly) -- see post_groups.studio_asset_id's
    // own column comment. StudioPostTab.tsx sends this whenever
    // selectedAsset is set.
    const studioAssetIdEntry = formData.get("studioAssetId");
    const studioAssetIdParsed =
      typeof studioAssetIdEntry === "string" ? Number(studioAssetIdEntry) : NaN;
    const studioAssetId =
      Number.isInteger(studioAssetIdParsed) && studioAssetIdParsed > 0
        ? studioAssetIdParsed
        : null;

    // Idempotency (2026-08-20 audit pass): the client generates one key
    // per Post-now confirmation-dialog open and resends the SAME key on
    // every network attempt for that one user action (initial try,
    // browser auto-retry, double-click). Optional -- a request with no
    // key behaves exactly as before, so an old client build during
    // rollout still works, it's just unprotected. See
    // post_groups.idempotency_key's own migration comment for the full
    // design (payload_hash excludes raw file bytes and any token).
    const idempotencyKeyEntry = formData.get("idempotencyKey");
    const idempotencyKey =
      typeof idempotencyKeyEntry === "string" && idempotencyKeyEntry.length > 0
        ? idempotencyKeyEntry
        : null;

    const payloadHash = idempotencyKey
      ? hashIdempotencyPayload({
          socialAccountIds: [...socialAccountIds].sort((a, b) => a - b),
          caption,
          studioAssetId,
          mediaType: isVideo ? "video" : "image",
          fileName: fileEntry.name,
          fileSize: fileEntry.size,
        })
      : null;

    if (idempotencyKey) {
      const existingGroup = await db.query<{
        id: string;
        payload_hash: string | null;
      }>(
        `SELECT id, payload_hash FROM post_groups WHERE tenant_id = $1 AND idempotency_key = $2;`,
        [tenantId, idempotencyKey],
      );

      const existing = existingGroup.rows[0];

      if (existing) {
        if (existing.payload_hash !== payloadHash) {
          return NextResponse.json(
            {
              error:
                "This action was already submitted with different content. Please refresh and try again.",
            },
            { status: 409 },
          );
        }

        return NextResponse.json(
          await buildReplayResponse(Number(existing.id)),
          { status: 200 },
        );
      }
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    let fileBuffer: Buffer = Buffer.from(arrayBuffer);
    let fileName = fileEntry.name;
    let effectiveMimeType = mimeType;

    // Instagram's content-publishing endpoint only accepts JPEG for
    // image_url (confirmed against Meta's own docs, 2026-08-17). Media is
    // now shared across every selected channel (saved once, see below),
    // so the conversion runs up front whenever ANY selected account is
    // Instagram -- JPEG posts fine to Facebook too, so this never needs a
    // second saved variant just for a mixed Facebook+Instagram batch.
    const anyInstagramSelected = foundAccounts.some(
      (row) => row.platform === "instagram",
    );

    if (anyInstagramSelected && isImage && mimeType !== "image/jpeg") {
      fileBuffer = await convertImageToJpeg(fileBuffer);
      fileName = fileName.replace(/\.[^.]+$/, "") + ".jpg";
      effectiveMimeType = "image/jpeg";
    }

    const savedMedia = await saveMediaFile({
      subdirectory: `publishing/${tenantId}`,
      filename: fileName,
      data: fileBuffer,
    });

    // Instagram fetches media itself from a URL it can reach (unlike
    // Facebook's direct multipart byte upload) -- must be absolute, see
    // getAppUrl's own comment for why request.url can't be used directly
    // in prod.
    const absoluteMediaUrl = `${getAppUrl(request)}${savedMedia.url}`;

    // Database preparation phase (2026-08-21 corrective audit): the
    // post_groups row and every publishing_jobs row for it are created
    // atomically -- either the whole group commits with a job for every
    // selected account, or none of it exists at all. The external
    // provider call happens strictly AFTER this returns/commits (see
    // preparePostGroupAndJobs's own comment for why the transaction
    // can't span the outbound API call too).
    const prepared = await preparePostGroupAndJobs({
      tenantId,
      caption,
      mediaUrl: savedMedia.url,
      mediaType: isVideo ? "video" : "image",
      userId: user.id,
      studioAssetId,
      idempotencyKey,
      payloadHash,
      accounts: foundAccounts,
    });

    if (prepared.kind === "conflict") {
      return NextResponse.json(
        {
          error:
            "This action was already submitted with different content. Please refresh and try again.",
        },
        { status: 409 },
      );
    }

    if (prepared.kind === "replay") {
      return NextResponse.json(await buildReplayResponse(prepared.postGroupId), {
        status: 200,
      });
    }

    const { postGroupId, jobIdByAccountId } = prepared;

    const results: JobResult[] = [];

    // Ids that never matched a real row -- reported back as failed
    // "jobs" without ever touching publishing_jobs (no social_account_id
    // to satisfy its NOT NULL FK), same "report, don't block the rest of
    // the batch" principle as an inactive/expired account below.
    for (const id of socialAccountIds) {
      if (!accountById.has(id)) {
        results.push({
          socialAccountId: id,
          jobId: null,
          platform: null,
          pageName: null,
          status: "failed",
          error: "ไม่พบบัญชีนี้",
        });
      }
    }

    async function publishToAccount(account: SocialAccountRow): Promise<void> {
      const jobId = jobIdByAccountId.get(Number(account.id))!;

      // Checked live, not just trusting the stored status flag -- the
      // daily sweep (check-token-expiry) runs once a day, so a token
      // that expired in the last 24h might still say 'active' here.
      const isPastExpiry =
        account.expires_at !== null &&
        new Date(account.expires_at).getTime() <= Date.now();

      if (account.status === "inactive" || isPastExpiry) {
        const message = `Page "${account.page_name}"'s connection has expired. Please reconnect before posting.`;

        await db.query(
          `UPDATE publishing_jobs SET status = 'failed', error_message = $1 WHERE id = $2;`,
          [message, jobId],
        );

        results.push({
          socialAccountId: Number(account.id),
          jobId,
          platform: account.platform,
          pageName: account.page_name,
          status: "failed",
          error: message,
        });

        return;
      }

      const pageAccessToken = decryptToken(
        account.access_token_ciphertext,
        account.access_token_iv,
      );

      try {
        const result = await publishToChannel({
          platform: account.platform,
          pageId: account.page_id,
          pageAccessToken,
          caption,
          fileBuffer,
          fileName,
          mimeType: effectiveMimeType,
          isVideo,
          absoluteMediaUrl,
        });

        if (result.outcome === "processing") {
          // TikTok-only (2026-09-03): chunk upload succeeded, but TikTok
          // hasn't reported a terminal outcome yet -- facebook_post_id
          // holds the publish_id so poll-tiktok-processing-cron.sh knows
          // which TikTok job to check. Not an error, not yet a success.
          await db.query(
            `UPDATE publishing_jobs SET status = 'processing', facebook_post_id = $1 WHERE id = $2;`,
            [result.providerJobId, jobId],
          );

          results.push({
            socialAccountId: Number(account.id),
            jobId,
            platform: account.platform,
            pageName: account.page_name,
            status: "processing",
          });

          return;
        }

        await db.query(
          `
            UPDATE publishing_jobs
            SET status = 'posted', facebook_post_id = $1, posted_at = NOW()
            WHERE id = $2;
          `,
          [result.externalPostId, jobId],
        );

        results.push({
          socialAccountId: Number(account.id),
          jobId,
          platform: account.platform,
          pageName: account.page_name,
          status: "posted",
          externalPostId: result.externalPostId,
        });
      } catch (postError) {
        const message = describePublishError(account.platform, postError);

        await db.query(
          `UPDATE publishing_jobs SET status = 'failed', error_message = $1 WHERE id = $2;`,
          [message, jobId],
        );

        results.push({
          socialAccountId: Number(account.id),
          jobId,
          platform: account.platform,
          pageName: account.page_name,
          status: "failed",
          error: message,
        });
      }
    }

    // allSettled, not all -- one channel's Graph API error must never
    // prevent another channel's attempt from running or being reported.
    // Every branch inside publishToAccount already catches its own
    // errors and pushes a result, so this never actually rejects; the
    // wrapper exists only so a genuinely unexpected throw (a bug, not a
    // platform API error) can't take down the other channels either.
    await Promise.allSettled(foundAccounts.map(publishToAccount));

    return NextResponse.json(
      {
        postGroupId,
        mediaUrl: savedMedia.url,
        jobs: results,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Publishing post failed:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "An error occurred while posting",
      },
      { status: 500 },
    );
  }
}
