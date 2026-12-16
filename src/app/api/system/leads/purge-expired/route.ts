import { NextRequest, NextResponse } from "next/server";

import { insertAuditEntry } from "@/lib/admin-audit";
import { db } from "@/lib/db";
import { purgeExpiredLeads } from "@/lib/leads";
import { isAuthorizedCronRequest } from "@/lib/publishing-cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Daily retention sweep for agency-site leads (scripts/purge-expired-leads-cron.sh).
// Deletes leads untouched for 2 years, except status 'won' (customers), per
// /privacy. Every run writes one leads.purge audit row with the count and
// cutoff only -- never which leads or anything about them.
export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const client = await db.connect();

  try {
    // Purge and its audit row commit together: a deletion is never left
    // unrecorded.
    await client.query("BEGIN");
    const result = await purgeExpiredLeads(client);
    await insertAuditEntry(client, {
      userId: null,
      action: "leads.purge",
      target: "leads",
      detail: { deleted: result.deleted, cutoff: result.cutoff },
    });
    await client.query("COMMIT");

    console.log(`[system/leads/purge-expired] deleted ${result.deleted} lead(s) older than ${result.cutoff}`);

    return NextResponse.json({ ...result, checkedAt: new Date().toISOString() });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(
      "[system/leads/purge-expired] failed",
      error instanceof Error ? error.name : "unknown error",
    );
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  } finally {
    client.release();
  }
}
