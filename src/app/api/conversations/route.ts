import { NextResponse } from "next/server";

import { db } from "@/lib/db";

export async function GET() {
  try {
    const result = await db.query(`
      SELECT
        session_id,
        tenant_id,
        user_id,
        channel,
        COUNT(*)::int AS total_messages,
        MIN(created_at) AS started_at,
        MAX(created_at) AS last_message_at,
        (
          ARRAY_AGG(
            user_message
            ORDER BY created_at DESC
          )
        )[1] AS latest_user_message,
        (
          ARRAY_AGG(
            ai_message
            ORDER BY created_at DESC
          )
        )[1] AS latest_ai_message
      FROM message_logs
      WHERE session_id IS NOT NULL
      GROUP BY
        session_id,
        tenant_id,
        user_id,
        channel
      ORDER BY last_message_at DESC;
    `);

    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("Conversations API error:", error);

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