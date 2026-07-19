import { db } from "@/lib/db";

const SECRETARY_MALI_USER_ID = "secretary-mali-owner";
const SECRETARY_MALI_CHANNEL = "secretary_mali";

type TaskChatContextRow = {
  session_id: string | null;
  tenant_id: string;
  title: string;
};

/**
 * Writes a standalone assistant-only turn (no paired Owner question) into
 * the Secretary Mali conversation that created the given Task, so it
 * survives a page reload / session resume instead of only existing as
 * client-side optimistic state. Silently no-ops when the Task has no
 * originating chat session (manual Tasks, or Tasks approved from a context
 * outside the chat) -- there is nothing to deliver into.
 */
export async function appendFileDeliveryMessage(input: {
  taskId: number;
  contentItemCount: number;
}): Promise<void> {
  if (input.contentItemCount <= 0) {
    return;
  }

  const result = await db.query<TaskChatContextRow>(
    `
      SELECT tasks.session_id, tenants.tenant_id, tasks.title
      FROM tasks
      JOIN tenants ON tenants.id = tasks.tenant_id
      WHERE tasks.id = $1
      LIMIT 1;
    `,
    [input.taskId],
  );

  const row = result.rows[0];

  if (!row || !row.session_id) {
    return;
  }

  const metadata = {
    type: "file_delivery",
    download: {
      taskId: input.taskId,
      taskTitle: row.title,
    },
  };

  await db.query(
    `
      INSERT INTO message_logs (
        session_id,
        user_id,
        channel,
        user_message,
        ai_message,
        created_at,
        tenant_id,
        metadata
      )
      VALUES (
        $1::uuid,
        $2,
        $3,
        NULL,
        $4,
        NOW(),
        $5,
        $6::jsonb
      );
    `,
    [
      row.session_id,
      SECRETARY_MALI_USER_ID,
      SECRETARY_MALI_CHANNEL,
      `ไฟล์สำหรับ content ${input.contentItemCount} ชิ้นนะคะ`,
      row.tenant_id,
      JSON.stringify(metadata),
    ],
  );
}
