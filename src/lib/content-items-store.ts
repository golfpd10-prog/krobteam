import type { ContentWriterItem } from "@/lib/content-writer";
import { db } from "@/lib/db";

export type ContentItemStatus =
  | "generated"
  | "revision_requested"
  | "revising"
  | "revised"
  | "revision_failed";

export type StoredContentItem = {
  id: number;
  workflowId: number;
  taskId: number;
  tenantId: number;
  sequence: number;
  contentJson: ContentWriterItem;
  status: ContentItemStatus;
  revisionNote: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Strips internal AI-generation fields (funnelStage, contentPillar,
 * imageDirection, videoDirection) from each item's contentJson before it
 * reaches an Owner session's browser -- ContentItemsPreview is a Client
 * Component, so passing the raw StoredContentItem[] ships these fields via
 * RSC props even where nothing renders them. Keeps sequence/title/format/
 * hook/caption/callToAction, which is everything the Owner-facing preview
 * and revise flow actually use.
 */
export function redactContentItemsForOwner(
  items: StoredContentItem[],
): StoredContentItem[] {
  return items.map((item) => ({
    ...item,
    contentJson: {
      ...item.contentJson,
      funnelStage: "",
      contentPillar: "",
      imageDirection: null,
      videoDirection: null,
    },
  }));
}

type ContentItemRow = {
  id: string;
  workflow_id: string;
  task_id: string;
  tenant_id: string;
  sequence: number;
  content_json: ContentWriterItem;
  status: ContentItemStatus;
  revision_note: string | null;
  created_at: string;
  updated_at: string;
};

function mapContentItemRow(row: ContentItemRow): StoredContentItem {
  return {
    id: Number(row.id),
    workflowId: Number(row.workflow_id),
    taskId: Number(row.task_id),
    tenantId: Number(row.tenant_id),
    sequence: row.sequence,
    contentJson: row.content_json,
    status: row.status,
    revisionNote: row.revision_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Seeds one row per Content Writer item the first (and only) time that
 * step completes for a Workflow. ON CONFLICT DO NOTHING keeps this safe
 * to call again without clobbering rows a revision has already touched.
 */
export async function createContentItems(input: {
  workflowId: number;
  taskId: number;
  tenantId: number;
  items: ContentWriterItem[];
}): Promise<void> {
  for (const item of input.items) {
    await db.query(
      `
        INSERT INTO content_items (
          workflow_id,
          task_id,
          tenant_id,
          sequence,
          content_json,
          status
        )
        VALUES ($1, $2, $3, $4, $5::jsonb, 'generated')
        ON CONFLICT (workflow_id, sequence) DO NOTHING;
      `,
      [
        input.workflowId,
        input.taskId,
        input.tenantId,
        item.sequence,
        JSON.stringify(item),
      ],
    );
  }
}

export async function getContentItemsForWorkflow(
  workflowId: number,
): Promise<StoredContentItem[]> {
  const result = await db.query<ContentItemRow>(
    `
      SELECT
        id,
        workflow_id,
        task_id,
        tenant_id,
        sequence,
        content_json,
        status,
        revision_note,
        created_at,
        updated_at
      FROM content_items
      WHERE workflow_id = $1
      ORDER BY sequence ASC;
    `,
    [workflowId],
  );

  return result.rows.map(mapContentItemRow);
}

export async function getContentItemById(
  id: number,
): Promise<StoredContentItem | null> {
  const result = await db.query<ContentItemRow>(
    `
      SELECT
        id,
        workflow_id,
        task_id,
        tenant_id,
        sequence,
        content_json,
        status,
        revision_note,
        created_at,
        updated_at
      FROM content_items
      WHERE id = $1
      LIMIT 1;
    `,
    [id],
  );

  const row = result.rows[0];

  return row ? mapContentItemRow(row) : null;
}

export async function setContentItemStatus(
  id: number,
  status: ContentItemStatus,
  revisionNote: string | null,
): Promise<void> {
  await db.query(
    `
      UPDATE content_items
      SET
        status = $2,
        revision_note = $3,
        updated_at = NOW()
      WHERE id = $1;
    `,
    [id, status, revisionNote],
  );
}

export async function applyContentItemRevision(
  id: number,
  revisedItem: ContentWriterItem,
): Promise<StoredContentItem> {
  const result = await db.query<ContentItemRow>(
    `
      UPDATE content_items
      SET
        content_json = $2::jsonb,
        status = 'revised',
        updated_at = NOW()
      WHERE id = $1
      RETURNING
        id,
        workflow_id,
        task_id,
        tenant_id,
        sequence,
        content_json,
        status,
        revision_note,
        created_at,
        updated_at;
    `,
    [id, JSON.stringify(revisedItem)],
  );

  const row = result.rows[0];

  if (!row) {
    throw new Error(`Content item ${id} not found`);
  }

  return mapContentItemRow(row);
}
