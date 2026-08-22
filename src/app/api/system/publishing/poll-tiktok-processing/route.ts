import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";
import { checkInboxVideoStatus } from "@/lib/tiktok-content";
import { decryptToken } from "@/lib/token-encryption";

export const dynamic = "force-dynamic";

// TikTok Content async processing (2026-09-03). publishing-job.ts's
// TikTok branch no longer waits inline for TikTok to finish processing a
// chunk-uploaded video -- publishing/post/route.ts (and the retry route)
// record that outcome as publishing_jobs.status='processing' and return
// immediately instead. This sweep is what actually resolves those rows,
// running frequently (every 1-2 min, see poll-tiktok-processing-cron.sh)
// since TikTok's own processing is usually well under a minute -- but
// capped by DEADLINE_HOURS below for the cases TikTok's own docs say can
// take hours.
const DEADLINE_HOURS = 6;

type ProcessingJobRow = {
  id: string;
  created_at: string;
  publish_id: string | null;
  access_token_ciphertext: string;
  access_token_iv: string;
  page_name: string;
};

export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // TikTok-only -- Facebook/Instagram never pass through 'processing' at
  // all (see publishing-job.ts), so no platform filter is strictly
  // needed, but explicit here anyway: this route's whole design
  // (publish_id in facebook_post_id, TikTok's specific status/fetch
  // shape) assumes TikTok, not "any future platform that might reuse
  // 'processing' differently".
  const jobs = await db.query<ProcessingJobRow>(
    `
      SELECT pj.id, pj.created_at, pj.facebook_post_id AS publish_id,
             sa.access_token_ciphertext, sa.access_token_iv, sa.page_name
      FROM publishing_jobs pj
      JOIN social_accounts sa ON sa.id = pj.social_account_id
      WHERE pj.status = 'processing' AND sa.platform = 'tiktok';
    `,
  );

  const results: {
    jobId: number;
    outcome: "posted" | "failed" | "needs_review" | "still_processing";
    error?: string;
  }[] = [];

  // Sequential, same reasoning as every other cron sweep in this app
  // (refresh-tiktok-content-token/route.ts etc.) -- realistically at most
  // a handful of jobs 'processing' at once, nothing waiting on this
  // synchronously.
  for (const job of jobs.rows) {
    const jobId = Number(job.id);

    if (!job.publish_id) {
      // Should be unreachable -- publishing/post/route.ts and the retry
      // route always set facebook_post_id in the SAME statement that
      // sets status='processing'. Defensive only: surface it as
      // needs_review (an Owner can check the TikTok app directly) rather
      // than looping on a row this sweep can never actually resolve.
      await db.query(
        `UPDATE publishing_jobs SET status = 'needs_review', error_message = $1 WHERE id = $2;`,
        ["Missing TikTok publish_id -- check the TikTok app inbox directly.", jobId],
      );
      results.push({ jobId, outcome: "needs_review", error: "missing publish_id" });
      continue;
    }

    try {
      const accessToken = decryptToken(
        job.access_token_ciphertext,
        job.access_token_iv,
      );

      const status = await checkInboxVideoStatus({
        accessToken,
        publishId: job.publish_id,
      });

      if (status.resolved && status.success) {
        await db.query(
          `UPDATE publishing_jobs SET status = 'posted', posted_at = NOW() WHERE id = $1;`,
          [jobId],
        );
        results.push({ jobId, outcome: "posted" });
        continue;
      }

      if (status.resolved && !status.success) {
        const message = `TikTok reported the upload failed: ${status.failReason ?? "unknown reason"}`;

        await db.query(
          `UPDATE publishing_jobs SET status = 'failed', error_message = $1 WHERE id = $2;`,
          [message, jobId],
        );
        results.push({ jobId, outcome: "failed", error: message });
        continue;
      }

      // Not resolved yet -- check this job's own deadline before leaving
      // it for the next sweep.
      const ageHours =
        (Date.now() - new Date(job.created_at).getTime()) / (1000 * 60 * 60);

      if (ageHours >= DEADLINE_HOURS) {
        const message = `TikTok did not confirm processing within ${DEADLINE_HOURS}h -- check the TikTok app inbox directly.`;

        await db.query(
          `UPDATE publishing_jobs SET status = 'needs_review', error_message = $1 WHERE id = $2;`,
          [message, jobId],
        );
        results.push({ jobId, outcome: "needs_review", error: message });
        continue;
      }

      results.push({ jobId, outcome: "still_processing" });
    } catch (error) {
      // A transient error calling TikTok's own status endpoint -- leave
      // the job as 'processing' (no DB write) so the next sweep retries
      // the check itself; only TikTok's own definitive FAILED/deadline
      // above ever moves a job out of 'processing'.
      const message = error instanceof Error ? error.message : String(error);

      console.error(
        `poll-tiktok-processing: status check failed for job ${jobId} (${job.page_name}), will retry next sweep:`,
        error,
      );
      results.push({ jobId, outcome: "still_processing", error: message });
    }
  }

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    deadlineHours: DEADLINE_HOURS,
    candidateCount: jobs.rows.length,
    results,
  });
}
