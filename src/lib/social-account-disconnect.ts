import { db } from "@/lib/db";

// Agenda CMO auto-publish worker, Round 6 (2026-08-29): decision 3's
// account-disconnect warning. Confirmed via direct code read before this
// round started: DELETE /api/app/publishing/accounts/[id] was a plain,
// unconditional DELETE with zero check for auto-publish schedules still
// referencing the account -- social_accounts -> studio_scheduled_posts is
// ON DELETE CASCADE, so disconnecting silently destroyed every pending
// schedule (and its own consent/audit trail, cascading further) with no
// warning anywhere.
//
// Three-tier outcome, extending decision 3's original "warn and confirm"
// design to account for status values that didn't exist when that
// decision was made (claimed/publishing/needs_review, all added by later
// rounds):
//   - in_flight (claimed/publishing): the worker may be actively mid-
//     transaction or mid-provider-call for this account RIGHT NOW --
//     disconnecting here risks the exact "partial mutation that can't be
//     recovered" class of bug (a token disappearing out from under an
//     in-flight provider call). Hard-blocked, not just warned -- no
//     `confirmed` flag can override this, only waiting for the row to
//     leave this state can.
//   - needs_confirmation (scheduled/blocked/needs_review): genuinely
//     pending or unresolved, but not actively in flight -- decision 3's
//     own "warn and confirm" applies here.
//   - Terminal (published/partially_failed/failed/cancelled): nothing
//     pending to lose beyond historical record, already covered by the
//     same disclosed hard-delete-cascade limitation Round 4 established
//     for the schedule cancel button -- no extra friction.
export type AffectedSchedule = {
  id: number;
  scheduledAt: string;
  status: string;
};

export type DisconnectAccountResult =
  | { outcome: "disconnected" }
  | { outcome: "in_flight"; count: number }
  | { outcome: "needs_confirmation"; affected: AffectedSchedule[] }
  | { outcome: "not_found" };

const PENDING_STATUSES = new Set(["scheduled", "blocked", "needs_review"]);
const IN_FLIGHT_STATUSES = new Set(["claimed", "publishing"]);

export async function disconnectSocialAccount(
  tenantId: number,
  accountId: number,
  actorUserId: number,
  confirmed: boolean,
): Promise<DisconnectAccountResult> {
  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const accountResult = await client.query<{
      id: string;
      tenant_id: string;
      page_name: string;
      platform: string;
    }>(
      `SELECT id, tenant_id, page_name, platform FROM social_accounts WHERE id = $1 AND tenant_id = $2 FOR UPDATE;`,
      [accountId, tenantId],
    );

    const account = accountResult.rows[0];

    if (!account) {
      await client.query("ROLLBACK");
      return { outcome: "not_found" };
    }

    // Locks every non-terminal schedule for this account -- deliberately
    // plain FOR UPDATE (not SKIP LOCKED): if the worker's own claim
    // transaction (agenda-cmo-worker.ts's claimDueSchedules, which uses
    // FOR UPDATE SKIP LOCKED) currently holds this lock, this call WAITS
    // for it to commit/rollback rather than racing past it -- by the time
    // this SELECT returns, it always reflects a fully-settled state, never
    // a torn intermediate one. A row already 'publishing' (the worker's
    // provider call itself runs OUTSIDE any transaction, per Round 3's
    // architecture, so no lock is held at that point) is caught by the
    // explicit status check below instead, not by the lock itself.
    const scheduleResult = await client.query<{
      id: string;
      status: string;
      scheduled_at: string;
    }>(
      `
        SELECT id, status, scheduled_at
        FROM studio_scheduled_posts
        WHERE social_account_id = $1
          AND status NOT IN ('published', 'partially_failed', 'failed', 'cancelled')
        FOR UPDATE;
      `,
      [accountId],
    );

    const inFlight = scheduleResult.rows.filter((row) => IN_FLIGHT_STATUSES.has(row.status));

    if (inFlight.length > 0) {
      await client.query("ROLLBACK");
      return { outcome: "in_flight", count: inFlight.length };
    }

    const pending = scheduleResult.rows.filter((row) => PENDING_STATUSES.has(row.status));

    if (pending.length > 0 && !confirmed) {
      await client.query("ROLLBACK");
      return {
        outcome: "needs_confirmation",
        affected: pending.map((row) => ({
          id: Number(row.id),
          scheduledAt: row.scheduled_at,
          status: row.status,
        })),
      };
    }

    // Written to social_account_events, NOT scheduled_post_events -- the
    // latter is about to be cascade-deleted along with every affected
    // schedule in this same transaction (studio_scheduled_posts ->
    // scheduled_post_events is ON DELETE CASCADE), so an event logged
    // there would be destroyed before this transaction even commits. Only
    // non-secret fields: actor, page name/platform (not a token), and
    // each affected schedule's id/status -- never a caption.
    await client.query(
      `INSERT INTO social_account_events (tenant_id, social_account_id, event_type, detail) VALUES ($1, $2, 'account_disconnected', $3::jsonb);`,
      [
        tenantId,
        accountId,
        JSON.stringify({
          actorUserId,
          pageName: account.page_name,
          platform: account.platform,
          affectedScheduleCount: pending.length,
          affectedScheduleIds: pending.map((row) => Number(row.id)),
        }),
      ],
    );

    await client.query(`DELETE FROM social_accounts WHERE id = $1;`, [accountId]);

    await client.query("COMMIT");

    return { outcome: "disconnected" };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
