import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { readMediaFileFromUrl } from "@/lib/media-storage";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";
import { describePublishError, publishToChannel } from "@/lib/publishing-job";
import { decryptToken } from "@/lib/token-encryption";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

type FailedJobRow = {
  id: string;
  tenant_id: string;
  status: string;
  caption: string | null;
  media_url: string | null;
  media_type: "image" | "video";
  social_account_id: string;
  platform: "facebook" | "instagram" | "tiktok";
  page_id: string;
  page_name: string;
  access_token_ciphertext: string;
  access_token_iv: string;
  account_status: "active" | "expiring_soon" | "inactive";
  expires_at: string | null;
};

function parsePositiveInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

// Owner/Admin-triggered "retry" button on a single failed channel of a
// (possibly multi-channel) post -- see publishing/post/route.ts's own
// fan-out comment for why a failed channel is never auto-retried. Mirrors
// tasks/[id]/marketing-workflow/retry/route.ts's shape (tenant-scope
// check, require the current status to actually be 'failed', re-run the
// same underlying action) -- but re-publishes through publishToChannel
// (publishing-job.ts) instead of resuming a workflow, and only ever
// touches THIS ONE job/channel, never its siblings under the same
// post_group_id.
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const jobId = parsePositiveInteger(id);

  if (jobId === null) {
    return NextResponse.json({ error: "Invalid job id" }, { status: 400 });
  }

  const lookupResult = await db.query<{ id: string; tenant_id: string }>(
    `SELECT id, tenant_id FROM publishing_jobs WHERE id = $1;`,
    [jobId],
  );

  const lookup = lookupResult.rows[0];

  if (!lookup) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }

  try {
    await assertTenantAccessible(Number(lookup.tenant_id));
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }

    throw scopeError;
  }

  // Atomic claim (2026-08-20 audit pass): the sole concurrency guard for
  // this whole route. Two simultaneous retry requests for the same job
  // (double-click, or a client retry racing a slow first attempt) both
  // reach this UPDATE, but Postgres serializes them via the row lock --
  // only whichever one's WHERE clause still matches status='failed' at
  // its turn actually flips the row (to 'retrying', see
  // publishing_jobs_status_check's own migration comment), and only that
  // one gets a row back. The loser sees 0 rows and reports the same 409
  // as any other "not in failed state" case, without ever calling
  // publishToChannel a second time for the same failure.
  const claimResult = await db.query<FailedJobRow>(
    `
      UPDATE publishing_jobs
      SET status = 'retrying'
      WHERE id = $1 AND status = 'failed'
      RETURNING id, tenant_id, status, caption, media_url, media_type, social_account_id;
    `,
    [jobId],
  );

  if (claimResult.rowCount === 0) {
    return NextResponse.json(
      { error: "This job is not in a failed state" },
      { status: 409 },
    );
  }

  const jobDetailResult = await db.query<FailedJobRow>(
    `
      SELECT
        pj.id, pj.tenant_id, pj.status, pj.caption, pj.media_url, pj.media_type,
        pj.social_account_id,
        sa.platform, sa.page_id, sa.page_name,
        sa.access_token_ciphertext, sa.access_token_iv,
        sa.status AS account_status, sa.expires_at
      FROM publishing_jobs pj
      JOIN social_accounts sa ON sa.id = pj.social_account_id
      WHERE pj.id = $1;
    `,
    [jobId],
  );

  const job = jobDetailResult.rows[0];

  // Every early-return below must revert the claim (status back to
  // 'failed') before responding -- these checks used to run BEFORE any
  // status mutation existed; now that the atomic claim above already
  // flipped the row to 'retrying', leaving it there on a validation
  // failure would strand the job with no retry button (the UI only shows
  // one for 'failed') and no way out short of a manual DB fix.
  async function revertClaim(): Promise<void> {
    await db.query(`UPDATE publishing_jobs SET status = 'failed' WHERE id = $1;`, [
      jobId,
    ]);
  }

  // publishToChannel below can still throw before reaching either of this
  // route's own UPDATE...SET status='posted'/'failed' calls in its own
  // try/catch (e.g. the process crashing mid-request) -- that residual gap
  // (a job stuck in 'retrying' with no in-request handler left to revert
  // it) is a known, disclosed limit; real orphaned-job recovery is
  // deferred to the future Generation Job System round, same as this
  // round's other job-lifecycle items.
  const isPastExpiry =
    job.expires_at !== null && new Date(job.expires_at).getTime() <= Date.now();

  if (job.account_status === "inactive" || isPastExpiry) {
    await revertClaim();

    return NextResponse.json(
      {
        error: `Page "${job.page_name}"'s connection has expired. Please reconnect before retrying.`,
      },
      { status: 409 },
    );
  }

  if (!job.media_url) {
    await revertClaim();

    return NextResponse.json(
      { error: "This job has no stored media to retry with" },
      { status: 409 },
    );
  }

  const media = await readMediaFileFromUrl(job.media_url);

  if (!media) {
    await revertClaim();

    return NextResponse.json(
      { error: "Original media file could not be found on disk" },
      { status: 410 },
    );
  }

  const pageAccessToken = decryptToken(
    job.access_token_ciphertext,
    job.access_token_iv,
  );

  try {
    const result = await publishToChannel({
      platform: job.platform,
      pageId: job.page_id,
      pageAccessToken,
      caption: job.caption ?? "",
      fileBuffer: media.data,
      fileName: job.media_url.split("/").pop() ?? "retry-media",
      mimeType: media.mimeType,
      isVideo: job.media_type === "video",
      absoluteMediaUrl: `${getAppUrl(request)}${job.media_url}`,
    });

    if (result.outcome === "processing") {
      // TikTok-only (2026-09-03) -- same "not yet resolved" outcome the
      // main publish route handles; see that route's own comment.
      await db.query(
        `UPDATE publishing_jobs SET status = 'processing', facebook_post_id = $1, error_message = NULL WHERE id = $2;`,
        [result.providerJobId, jobId],
      );

      return NextResponse.json({
        jobId,
        status: "processing",
        providerJobId: result.providerJobId,
      });
    }

    await db.query(
      `
        UPDATE publishing_jobs
        SET status = 'posted', facebook_post_id = $1, error_message = NULL, posted_at = NOW()
        WHERE id = $2;
      `,
      [result.externalPostId, jobId],
    );

    return NextResponse.json({
      jobId,
      status: "posted",
      externalPostId: result.externalPostId,
    });
  } catch (postError) {
    const message = describePublishError(job.platform, postError);

    await db.query(
      `UPDATE publishing_jobs SET status = 'failed', error_message = $1 WHERE id = $2;`,
      [message, jobId],
    );

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
