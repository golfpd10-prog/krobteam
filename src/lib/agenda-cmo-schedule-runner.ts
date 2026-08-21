import { evaluateConsentIntegrity } from "@/lib/agenda-cmo-consent";
import { db } from "@/lib/db";
import {
  attemptChannelPublish,
  finalizeScheduleAggregate,
  getOrCreateSystemUserForTenant,
  preparePostGroupForSchedule,
} from "@/lib/agenda-cmo-publish-execution";
import { readMediaFileFromUrl } from "@/lib/media-storage";
import { createNotification, getScheduleNotificationContext } from "@/lib/notifications";

// Round 7 (2026-08-30): same "swallow, never throw" contract as the other
// two hook sites (agenda-cmo-worker.ts, agenda-cmo-publish-execution.ts).
async function notifySafely(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch {
    // Deliberately swallowed.
  }
}

// Agenda CMO auto-publish worker, Round 3 (2026-08-23): orchestrates one
// claimed studio_scheduled_posts row through pre-flight -> prepare ->
// attempt -> finalize, plus the two crash-recovery sweeps this round
// adds (stale-'publishing' resume, stale-'retrying' job recovery).
// Everything here is resume-safe by construction: re-running this
// function against the SAME row (a crash-and-restart, or the stale
// sweep calling it again) reuses the existing post_group via the
// deterministic idempotency key and only ever attempts a job that isn't
// already in a terminal/in-flight state -- see
// agenda-cmo-publish-execution.ts's own comments for exactly how.

async function logEvent(params: {
  scheduledPostId: number;
  tenantId: number;
  eventType: string;
  detail: Record<string, unknown>;
}): Promise<number> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, $3, $4::jsonb) RETURNING id;`,
    [params.scheduledPostId, params.tenantId, params.eventType, JSON.stringify(params.detail)],
  );

  return Number(result.rows[0].id);
}

// Returns the new scheduled_post_events.id when a real transition
// happened (used as the notification dedup_key anchor by the two
// call sites below that notify), or null when the UPDATE's WHERE clause
// didn't match (already blocked / raced with something else -- no new
// event, so no new notification either).
async function blockSchedule(params: {
  scheduledPostId: number;
  tenantId: number;
  reason: string;
  fromStatuses: string[];
}): Promise<number | null> {
  const updated = await db.query(
    `
      UPDATE studio_scheduled_posts
      SET status = 'blocked', error_message = $1
      WHERE id = $2 AND status = ANY($3::text[]);
    `,
    [params.reason, params.scheduledPostId, params.fromStatuses],
  );

  if (updated.rowCount && updated.rowCount > 0) {
    return await logEvent({
      scheduledPostId: params.scheduledPostId,
      tenantId: params.tenantId,
      eventType: "blocked",
      detail: { reason: params.reason },
    });
  }

  return null;
}

type ScheduleForExecution = {
  id: string;
  tenant_id: string;
  social_account_id: string;
  studio_asset_id: string | null;
  caption: string | null;
  scheduled_at: string;
  status: string;
  post_group_id: string | null;
  platform: "facebook" | "instagram";
  page_id: string;
  access_token_ciphertext: string;
  access_token_iv: string;
  account_status: "active" | "expiring_soon" | "inactive";
  account_tenant_id: string;
  expires_at: string | null;
  tenant_status: string;
  file_url: string | null;
  asset_type: "image" | "video" | null;
  auto_publish_consent_fingerprint: string | null;
  auto_publish_consent_timezone: string | null;
  auto_publish_consent_version: string | null;
};

const SCHEDULE_FOR_EXECUTION_SQL = `
  SELECT
    ssp.id, ssp.tenant_id, ssp.social_account_id, ssp.studio_asset_id, ssp.caption,
    ssp.scheduled_at, ssp.status, ssp.post_group_id,
    sa.platform, sa.page_id, sa.access_token_ciphertext, sa.access_token_iv,
    sa.status AS account_status, sa.tenant_id AS account_tenant_id, sa.expires_at,
    t.status AS tenant_status,
    asset.file_url, asset.type AS asset_type,
    ssp.auto_publish_consent_fingerprint, ssp.auto_publish_consent_timezone,
    ssp.auto_publish_consent_version
  FROM studio_scheduled_posts ssp
  JOIN social_accounts sa ON sa.id = ssp.social_account_id
  JOIN tenants t ON t.id = ssp.tenant_id
  LEFT JOIN studio_assets asset ON asset.id = ssp.studio_asset_id
  WHERE ssp.id = $1;
`;

export type ExecuteScheduleResult =
  | { outcome: "blocked"; reason: string }
  | { outcome: "no_media" }
  | { outcome: "executed"; terminal: boolean; aggregate: string };

// The single entry point for "do whatever this claimed schedule row
// needs done next" -- called both right after a fresh claim (status =
// 'claimed') and by the stale-'publishing' resume sweep (status already
// 'publishing', post_group_id already set). Both cases converge on the
// same pre-flight -> prepare -> attempt -> finalize sequence; prepare and
// attempt are no-ops when there's nothing left for them to do (existing
// group/job found, job already terminal), so calling this twice for the
// same row is always safe.
export async function executeClaimedSchedule(params: {
  scheduledPostId: number;
  appBaseUrl: string;
  workerId: string;
}): Promise<ExecuteScheduleResult> {
  const result = await db.query<ScheduleForExecution>(SCHEDULE_FOR_EXECUTION_SQL, [
    params.scheduledPostId,
  ]);

  const schedule = result.rows[0];

  if (!schedule) {
    return { outcome: "blocked", reason: "schedule_not_found" };
  }

  const tenantId = Number(schedule.tenant_id);
  const claimableStatuses = ["claimed", "publishing"];

  // Pre-flight (architecture plan §5 step 3, decision 4): tenant still
  // active, account still connected and not expired, asset still
  // resolvable. Run on every call (including resume) -- cheap (no
  // provider call), and re-checking is strictly safer than trusting a
  // pre-flight result from before a crash. "Plan lapsed" maps onto
  // tenants.status (the only lapse/suspension signal that exists in this
  // schema today -- there is no separate billing-plan-lapse column) --
  // disclosed simplification, not a guess dressed up as certainty.
  if (schedule.tenant_status !== "active") {
    const eventId = await blockSchedule({
      scheduledPostId: params.scheduledPostId,
      tenantId,
      reason: "tenant_inactive",
      fromStatuses: claimableStatuses,
    });

    if (eventId !== null) {
      await notifySafely(async () => {
        const context = await getScheduleNotificationContext(tenantId, params.scheduledPostId);
        if (!context) return;

        await createNotification(db, {
          tenantId,
          data: { type: "schedule_blocked_plan", pageName: context.pageName },
          targetUrl: `/app/agenda-cmo/${params.scheduledPostId}`,
          scheduledPostId: params.scheduledPostId,
          socialAccountId: context.socialAccountId,
          dedupKey: `schedule_blocked_plan:${params.scheduledPostId}:${eventId}`,
        });
      });
    }

    return { outcome: "blocked", reason: "tenant_inactive" };
  }

  const isPastExpiry =
    schedule.expires_at !== null && new Date(schedule.expires_at).getTime() <= Date.now();

  if (schedule.account_status === "inactive" || isPastExpiry) {
    const eventId = await blockSchedule({
      scheduledPostId: params.scheduledPostId,
      tenantId,
      reason: "connection_expired",
      fromStatuses: claimableStatuses,
    });

    if (eventId !== null) {
      await notifySafely(async () => {
        const context = await getScheduleNotificationContext(tenantId, params.scheduledPostId);
        if (!context) return;

        await createNotification(db, {
          tenantId,
          data: { type: "schedule_blocked_connection", pageName: context.pageName },
          targetUrl: `/app/agenda-cmo/${params.scheduledPostId}`,
          scheduledPostId: params.scheduledPostId,
          socialAccountId: context.socialAccountId,
          dedupKey: `schedule_blocked_connection:${params.scheduledPostId}:${eventId}`,
        });
      });
    }

    return { outcome: "blocked", reason: "connection_expired" };
  }

  if (!schedule.file_url || !schedule.asset_type) {
    await blockSchedule({
      scheduledPostId: params.scheduledPostId,
      tenantId,
      reason: "asset_missing",
      fromStatuses: claimableStatuses,
    });

    return { outcome: "blocked", reason: "asset_missing" };
  }

  // Round 4 corrective audit (2026-08-26): defense in depth, immediately
  // before this row would ever reach a Provider call (attemptChannelPublish,
  // further down). agenda-cmo-worker.ts's claimDueSchedules already runs
  // this exact same check once, inside the same transaction as the claim
  // itself -- so an ordinary fresh claim can never reach here with a
  // mismatch. This second check exists for the resume path specifically:
  // resumeStalePublishingSchedules can re-invoke this function against a
  // row that was claimed in an EARLIER worker run (possibly a while ago,
  // across a crash), and re-checking here catches anything that changed
  // the row directly in the gap since -- never trusted as "already
  // verified once, so it's still fine now".
  if (Number(schedule.account_tenant_id) !== tenantId) {
    await blockSchedule({
      scheduledPostId: params.scheduledPostId,
      tenantId,
      reason: "consent_cross_tenant_account",
      fromStatuses: claimableStatuses,
    });

    return { outcome: "blocked", reason: "consent_cross_tenant_account" };
  }

  const integrity = evaluateConsentIntegrity({
    current: {
      tenantId,
      scheduledPostId: params.scheduledPostId,
      studioAssetId: Number(schedule.studio_asset_id),
      caption: schedule.caption,
      platform: schedule.platform,
      socialAccountId: Number(schedule.social_account_id),
      scheduledAtUtc: new Date(schedule.scheduled_at).toISOString(),
      timezone: schedule.auto_publish_consent_timezone ?? "",
      consentVersion: schedule.auto_publish_consent_version ?? "",
    },
    storedFingerprint: schedule.auto_publish_consent_fingerprint,
  });

  if (!integrity.ok) {
    // Deliberately uses blockSchedule alone (same as every other pre-flight
    // reason in this function), not a separate 'consent_mismatch' event --
    // that event type is claimDueSchedules' own, for the earlier
    // claim-time check, which never routes through blockSchedule (it's a
    // manual UPDATE+INSERT inside the claim's own transaction). The
    // 'blocked' event's own detail.reason already carries the exact same
    // categorical reason string either way; nothing here needs to be
    // logged twice.
    const reason = `consent_${integrity.reason}`;

    await blockSchedule({
      scheduledPostId: params.scheduledPostId,
      tenantId,
      reason,
      fromStatuses: claimableStatuses,
    });

    return { outcome: "blocked", reason };
  }

  // Prepare (create-or-reuse) the post_group + the one publishing_jobs
  // row this channel gets -- see preparePostGroupForSchedule's own
  // comment for the 1-row-per-channel architecture note.
  const createdBy = await getOrCreateSystemUserForTenant(tenantId);

  const prepared = await preparePostGroupForSchedule({
    scheduledPostId: params.scheduledPostId,
    tenantId,
    socialAccountId: Number(schedule.social_account_id),
    studioAssetId: schedule.studio_asset_id ? Number(schedule.studio_asset_id) : null,
    caption: schedule.caption,
    mediaUrl: schedule.file_url,
    mediaType: schedule.asset_type,
    createdBy,
  });

  if (schedule.status === "claimed") {
    const flipped = await db.query(
      `
        UPDATE studio_scheduled_posts
        SET status = 'publishing', post_group_id = $1
        WHERE id = $2 AND status = 'claimed';
      `,
      [prepared.postGroupId, params.scheduledPostId],
    );

    if (flipped.rowCount && flipped.rowCount > 0) {
      await logEvent({
        scheduledPostId: params.scheduledPostId,
        tenantId,
        eventType: "publishing_started",
        detail: { postGroupId: prepared.postGroupId, resumed: prepared.resumed, workerId: params.workerId },
      });
    }
  }

  const media = await readMediaFileFromUrl(schedule.file_url);

  if (!media) {
    // Media file missing from disk -- distinct from "asset row missing"
    // above (the studio_assets row exists and points at a file_url, but
    // the file itself is gone). No job has been attempted yet in this
    // case (media is read before attemptChannelPublish is ever called),
    // so this is safe to surface as needs_review rather than silently
    // stalling forever -- a human must resolve it (re-upload or cancel),
    // same as the manual retry endpoint's own 410 case.
    const mediaMissingUpdate = await db.query(
      `
        UPDATE publishing_jobs
        SET status = 'needs_review', error_message = 'Original media file could not be found on disk'
        WHERE id = $1 AND status = 'pending';
      `,
      [prepared.jobId],
    );

    // Corrective audit, Round 7 (2026-08-31): gated on rowCount -- this
    // whole branch is resume-safe by construction (a second
    // executeClaimedSchedule call for a schedule whose media is STILL
    // missing would previously re-log 'channel_needs_review' and
    // re-invoke finalizeScheduleAggregate unconditionally, even though
    // the job was already 'needs_review' and nothing changed). Only log
    // a fresh audit event when the job's own status actually just
    // transitioned; finalizeScheduleAggregate is idempotent-safe on its
    // own now too (see its own comment), but skipping it here as well
    // when nothing changed avoids the redundant re-query.
    if ((mediaMissingUpdate.rowCount ?? 0) > 0) {
      await logEvent({
        scheduledPostId: params.scheduledPostId,
        tenantId,
        eventType: "channel_needs_review",
        detail: { jobId: prepared.jobId, reason: "media_missing", workerId: params.workerId },
      });

      await finalizeScheduleAggregate({
        scheduledPostId: params.scheduledPostId,
        tenantId,
        postGroupId: prepared.postGroupId,
        workerId: params.workerId,
      });
    }

    return { outcome: "no_media" };
  }

  await attemptChannelPublish({
    jobId: prepared.jobId,
    scheduledPostId: params.scheduledPostId,
    tenantId,
    platform: schedule.platform,
    pageId: schedule.page_id,
    pageAccessTokenCiphertext: schedule.access_token_ciphertext,
    pageAccessTokenIv: schedule.access_token_iv,
    caption: schedule.caption ?? "",
    fileBuffer: media.data,
    fileName: schedule.file_url.split("/").pop() ?? "scheduled-media",
    mimeType: media.mimeType,
    isVideo: schedule.asset_type === "video",
    absoluteMediaUrl: `${params.appBaseUrl}${schedule.file_url}`,
    workerId: params.workerId,
  });

  const finalized = await finalizeScheduleAggregate({
    scheduledPostId: params.scheduledPostId,
    tenantId,
    postGroupId: prepared.postGroupId,
    workerId: params.workerId,
  });

  return { outcome: "executed", terminal: finalized.terminal, aggregate: finalized.aggregate };
}

export type RetrySweepResult = {
  attempted: number;
};

// Auto-retry sweep: claims every publishing_jobs row that's a confirmed
// retriable failure, its 3-attempt cap not yet reached, and its backoff
// window elapsed -- across every tenant/schedule at once, same
// cross-tenant sweep shape as every other /api/system/* cron. Reuses
// attemptChannelPublish's own atomic claim as the sole concurrency guard
// (this query is a plain SELECT, not SELECT...FOR UPDATE, specifically
// because the real exactly-once guarantee lives in attemptChannelPublish's
// conditional UPDATE -- a second worker racing this same SELECT just
// finds 0 rows claimable when it tries).
export async function runRetrySweep(params: {
  appBaseUrl: string;
  workerId: string;
  batchSize: number;
}): Promise<RetrySweepResult> {
  // retry_disposition = 'retriable' is the ONLY thing that makes a
  // 'failed' job eligible here -- corrective audit (2026-08-24): the
  // first pass relied on attempt_count < 3 alone, which required
  // fabricating attempt_count = 3 for a permanent failure to keep it out
  // of this query. That fabrication is gone; a permanent or
  // ambiguous-turned-needs_review outcome is now structurally excluded
  // by disposition, with attempt_count always reflecting real attempts.
  const eligible = await db.query<{ id: string; scheduled_post_id: string | null }>(
    `
      SELECT pj.id, ssp.id AS scheduled_post_id
      FROM publishing_jobs pj
      JOIN post_groups pg ON pg.id = pj.post_group_id
      LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pg.id
      WHERE pj.status = 'failed'
        AND pj.retry_disposition = 'retriable'
        AND pj.attempt_count < 3
        AND (pj.next_retry_at IS NULL OR pj.next_retry_at <= NOW())
      ORDER BY pj.next_retry_at ASC NULLS FIRST
      LIMIT $1;
    `,
    [params.batchSize],
  );

  let attempted = 0;
  const affectedScheduleIds = new Set<number>();

  for (const row of eligible.rows) {
    if (row.scheduled_post_id) {
      affectedScheduleIds.add(Number(row.scheduled_post_id));
    }
  }

  for (const scheduledPostId of affectedScheduleIds) {
    const before = await db.query<{ status: string }>(
      `SELECT status FROM studio_scheduled_posts WHERE id = $1;`,
      [scheduledPostId],
    );

    if (before.rows[0]?.status !== "publishing") {
      continue;
    }

    const result = await executeClaimedSchedule({
      scheduledPostId,
      appBaseUrl: params.appBaseUrl,
      workerId: params.workerId,
    });

    if (result.outcome === "executed") {
      attempted += 1;
    }
  }

  return { attempted };
}

export type ResumeStalePublishingResult = {
  resumed: number;
};

// Crash-window sweeper for the "committed post_group+jobs, crashed
// during/after provider calls" gap (architecture plan §5's crash-window
// table). Distinct from Round 2's recoverStaleClaims (which only ever
// reverts a stale 'claimed' row back to 'scheduled' -- safe because
// nothing was created yet): a stale 'publishing' row may already have a
// posted channel, so it must NEVER revert to 'scheduled' (that would
// risk a second worker re-fanning-out and calling the provider again for
// an already-succeeded channel). Instead this re-claims it in place
// (status stays 'publishing', claimed_by/claimed_at refresh) and resumes
// via executeClaimedSchedule, which only ever attempts a job that isn't
// already terminal.
export async function resumeStalePublishingSchedules(params: {
  staleThresholdMs: number;
  appBaseUrl: string;
  workerId: string;
}): Promise<ResumeStalePublishingResult> {
  const client = await db.connect();
  let staleIds: number[] = [];

  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);

    const stale = await client.query<{ id: string }>(
      `
        SELECT id FROM studio_scheduled_posts
        WHERE status = 'publishing'
          AND claimed_at IS NOT NULL
          AND claimed_at < NOW() - ($1 || ' milliseconds')::interval
        FOR UPDATE SKIP LOCKED;
      `,
      [params.staleThresholdMs],
    );

    staleIds = stale.rows.map((row) => Number(row.id));

    if (staleIds.length > 0) {
      await client.query(
        `
          UPDATE studio_scheduled_posts
          SET claimed_by = $1, claimed_at = NOW()
          WHERE id = ANY($2::bigint[]) AND status = 'publishing';
        `,
        [params.workerId, staleIds],
      );

      for (const id of staleIds) {
        const row = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM studio_scheduled_posts WHERE id = $1;`,
          [id],
        );

        await client.query(
          `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', $3::jsonb);`,
          [id, row.rows[0].tenant_id, JSON.stringify({ recoveredFromStatus: "publishing", reason: "stale_publishing_recovery", workerId: params.workerId })],
        );
      }
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  for (const scheduledPostId of staleIds) {
    await executeClaimedSchedule({
      scheduledPostId,
      appBaseUrl: params.appBaseUrl,
      workerId: params.workerId,
    });
  }

  return { resumed: staleIds.length };
}

export type RecoverStaleJobClaimsResult = {
  recovered: number;
};

// A job stuck at 'retrying' (attemptChannelPublish's own in-flight claim
// state) means the process died somewhere between the claim and
// recording an outcome. Corrective audit (2026-08-24): the first pass
// reverted every such job to 'failed' uniformly, regardless of whether
// the provider had actually been contacted -- since attempt_count was
// incremented as part of the SAME claim that set status='retrying', a
// job whose provider call may have already succeeded looked identical to
// one that was never attempted at all, and both became immediately
// retry-eligible. That was a real risk of posting the same content
// twice on the real platform.
//
// This now branches on provider_call_started_at (see
// agenda-cmo-publish-execution.ts's attemptChannelPublish for how it's
// set, in the SAME atomic statement as the attempt_count increment,
// strictly before the network call):
//   - NULL -> the provider was never actually contacted for this claim.
//     Safe to simply release back to 'failed'/retriable -- no attempt
//     happened, so attempt_count (never incremented for this cycle) and
//     retry_disposition need no change; the job just needs its next
//     claim to be unblocked.
//   - NOT NULL -> the provider call may have reached the platform and we
//     cannot confirm the outcome. This is sent straight to
//     'needs_review' and MUST NEVER be reverted to a retryable 'failed'
//     -- a human must check the platform directly before anything
//     retries this again. Disclosed limitation: a crash landing exactly
//     between the marker write and the actual network call would also
//     produce a needs_review here even though the provider was never
//     truly contacted -- an accepted false positive, since it is strictly
//     safer than the alternative (a possible duplicate real post).
export async function recoverStaleJobClaims(params: {
  staleThresholdMs: number;
  workerId: string;
}): Promise<RecoverStaleJobClaimsResult> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '10s';`);

    const stale = await client.query<{
      id: string;
      tenant_id: string;
      post_group_id: string | null;
      scheduled_post_id: string | null;
      provider_call_started_at: string | null;
    }>(
      `
        SELECT pj.id, pj.tenant_id, pj.post_group_id, ssp.id AS scheduled_post_id, pj.provider_call_started_at
        FROM publishing_jobs pj
        LEFT JOIN post_groups pg ON pg.id = pj.post_group_id
        LEFT JOIN studio_scheduled_posts ssp ON ssp.post_group_id = pg.id
        WHERE pj.status = 'retrying'
          AND pj.retry_claimed_at IS NOT NULL
          AND pj.retry_claimed_at < NOW() - ($1 || ' milliseconds')::interval
        FOR UPDATE OF pj SKIP LOCKED;
      `,
      [params.staleThresholdMs],
    );

    if (stale.rows.length === 0) {
      await client.query("COMMIT");
      return { recovered: 0 };
    }

    const neverStartedIds = stale.rows.filter((row) => row.provider_call_started_at === null).map((row) => row.id);
    const providerStartedIds = stale.rows.filter((row) => row.provider_call_started_at !== null).map((row) => row.id);

    if (neverStartedIds.length > 0) {
      await client.query(
        `
          UPDATE publishing_jobs
          SET status = 'failed', retry_disposition = 'retriable', next_retry_at = NULL,
              retry_claimed_at = NULL, provider_call_started_at = NULL,
              error_message = COALESCE(error_message, 'Recovered from a stale claim -- provider was never contacted')
          WHERE id = ANY($1::bigint[]) AND status = 'retrying';
        `,
        [neverStartedIds],
      );
    }

    if (providerStartedIds.length > 0) {
      // Never retriable, ever -- retry_disposition stays NULL (not
      // 'retriable', not 'permanent': the classification is genuinely
      // unknown, exactly like a live ambiguous outcome from
      // attemptChannelPublish).
      await client.query(
        `
          UPDATE publishing_jobs
          SET status = 'needs_review', retry_disposition = NULL, next_retry_at = NULL,
              retry_claimed_at = NULL, provider_call_started_at = NULL,
              error_message = COALESCE(error_message, 'Recovered from a stale claim -- the provider call may have already reached the platform; outcome unconfirmed. Verify directly before taking any action.')
          WHERE id = ANY($1::bigint[]) AND status = 'retrying';
        `,
        [providerStartedIds],
      );
    }

    for (const row of stale.rows) {
      if (!row.scheduled_post_id) {
        continue;
      }

      const wasProviderStarted = row.provider_call_started_at !== null;

      await client.query(
        `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'claim_recovered', $3::jsonb);`,
        [row.scheduled_post_id, row.tenant_id, JSON.stringify({ recoveredFromStatus: "retrying", jobId: Number(row.id), reason: "stale_job_claim_recovery", providerCallStarted: wasProviderStarted, workerId: params.workerId })],
      );

      if (wasProviderStarted) {
        await client.query(
          `INSERT INTO scheduled_post_events (scheduled_post_id, tenant_id, event_type, detail) VALUES ($1, $2, 'channel_needs_review', $3::jsonb);`,
          [row.scheduled_post_id, row.tenant_id, JSON.stringify({ jobId: Number(row.id), reason: "stale_provider_call_unconfirmed", workerId: params.workerId })],
        );
      }
    }

    await client.query("COMMIT");

    // Recovering the stuck claim may have just made a job's outcome
    // terminal (e.g. it was the schedule's last open job and is now
    // exhausted-'failed') -- re-run aggregation for every affected
    // schedule so the parent status doesn't stay stuck at 'publishing'
    // forever waiting for a poll that will never come (this schedule is
    // not 'scheduled' anymore, so the normal claim query will never see
    // it again).
    for (const row of stale.rows) {
      if (!row.scheduled_post_id || !row.post_group_id) {
        continue;
      }

      await finalizeScheduleAggregate({
        scheduledPostId: Number(row.scheduled_post_id),
        tenantId: Number(row.tenant_id),
        postGroupId: Number(row.post_group_id),
        workerId: params.workerId,
      });
    }

    return { recovered: stale.rows.length };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
