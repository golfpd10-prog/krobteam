import { NextResponse } from "next/server";

import { db } from "@/lib/db";

export async function GET() {
  try {
    const result = await db.query(`
      WITH session_summary AS (
        SELECT
          COALESCE(tenant_id, '') AS tenant_key,
          user_id,
          channel,
          COUNT(*)::int AS total_sessions,
          MIN(created_at) AS first_seen_at,
          MAX(last_activity) AS last_activity_at,
          BOOL_OR(status = 'active') AS is_active
        FROM sessions
        GROUP BY
          COALESCE(tenant_id, ''),
          user_id,
          channel
      ),
      message_summary AS (
        SELECT
          COALESCE(tenant_id, '') AS tenant_key,
          user_id,
          channel,
          COUNT(*)::int AS total_messages,
          MAX(created_at) AS last_message_at
        FROM message_logs
        GROUP BY
          COALESCE(tenant_id, ''),
          user_id,
          channel
      )
      SELECT
        NULLIF(session_summary.tenant_key, '') AS tenant_id,
        session_summary.user_id,
        session_summary.channel,
        CASE
          WHEN session_summary.is_active THEN 'active'
          ELSE 'inactive'
        END AS status,
        session_summary.total_sessions,
        COALESCE(message_summary.total_messages, 0)::int AS total_messages,
        session_summary.first_seen_at,
        GREATEST(
          session_summary.last_activity_at,
          COALESCE(
            message_summary.last_message_at AT TIME ZONE 'Asia/Bangkok',
            session_summary.last_activity_at
          )
        ) AS last_activity
      FROM session_summary
      LEFT JOIN message_summary
        ON message_summary.tenant_key = session_summary.tenant_key
        AND message_summary.user_id = session_summary.user_id
        AND message_summary.channel = session_summary.channel
      ORDER BY last_activity DESC;
    `);

    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("Customers API error:", error);

    return NextResponse.json(
      {
        error: "Database Error",
      },
      {
        status: 500,
      },
    );
  }
}
