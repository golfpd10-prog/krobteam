import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function GET() {
  try {
    const [tenants, customers, conversations, knowledgeBases] =
      await Promise.all([
        db.query(`
          SELECT COUNT(*)::int AS total
          FROM tenants;
        `),

        db.query(`
          SELECT COUNT(DISTINCT user_id)::int AS total
          FROM sessions;
        `),

        db.query(`
          SELECT COUNT(*)::int AS total
          FROM message_logs;
        `),

        db.query(`
          SELECT COUNT(*)::int AS total
          FROM knowledge_bases;
        `),
      ]);

    return NextResponse.json({
      totalTenants: tenants.rows[0].total,
      totalCustomers: customers.rows[0].total,
      totalConversations: conversations.rows[0].total,
      totalKnowledgeBases: knowledgeBases.rows[0].total,
    });
  } catch (error) {
    console.error("Dashboard API error:", error);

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
