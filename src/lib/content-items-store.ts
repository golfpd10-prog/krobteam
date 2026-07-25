import type { ContentWriterItem } from "@/lib/content-writer";
import { db } from "@/lib/db";

export type ContentItemStatus =
  | "generated"
  | "revision_requested"
  | "revising"
  | "revised"
  | "revision_failed";

// Separate from ContentItemStatus above (which tracks in-flight AI
// revision progress) -- this tracks only whether the Owner has personally
// signed off on this exact card. See the per-card review flow
// (content-items-store.ts's approve/reset functions).
export type ContentItemApprovalStatus = "pending" | "approved";

export type StoredContentItem = {
  id: number;
  workflowId: number;
  taskId: number;
  tenantId: number;
  sequence: number;
  contentJson: ContentWriterItem;
  status: ContentItemStatus;
  approvalStatus: ContentItemApprovalStatus;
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
      // format (e.g. "Image Post") is exactly as raw/AI-schema as
      // funnelStage below -- free text the LLM fills in, not curated
      // Owner-facing copy. Missed in the original redaction pass; found via
      // a real Owner-facing page still showing "IMAGE POST" even after the
      // UI layer (ContentItemsPreview's hideTechnicalDetails) was fixed to
      // stop rendering it -- the value was still shipping in the page's
      // data payload regardless.
      format: "",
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
  approval_status: ContentItemApprovalStatus;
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
    approvalStatus: row.approval_status,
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

/**
 * Overwrites the content_json for each item a QA-gate-triggered Content
 * Writer revision just regenerated (rerunCreativeStepForRevision, both the
 * AI's own auto-bounce-back and an Owner's "ส่งกลับให้แก้"), keyed by
 * (workflow_id, sequence) same as createContentItems -- but DO UPDATE
 * instead of DO NOTHING, since a revision's entire point is for the live
 * row to change. createContentItems' DO NOTHING is for the one-time
 * initial seed, where there's nothing to update yet and the guard exists
 * only to protect a *later* per-item edit (applyContentItemRevision) from
 * ever being clobbered by a redundant re-seed of the same step; that
 * concern doesn't apply here, this call only ever fires when the whole
 * Content Writer step itself was just redone.
 *
 * markAsRevised controls the status badge only, never the content itself
 * (content_json always refreshes regardless -- the Owner must always see
 * the latest text). Pass true only when an Owner has already seen this
 * exact item and explicitly asked for a change (the "ส่งกลับให้แก้" path);
 * pass false for the AI's own automatic bounce-back, which typically
 * happens before the Owner has ever laid eyes on the content at all -- if
 * that path also stamped 'revised', the very first thing an Owner ever
 * sees could already misleadingly read "แก้ไขแล้ว" despite them never
 * having asked for or seen any prior version. false leaves any existing
 * status untouched rather than resetting it, so a row an Owner-requested
 * revision already flagged stays flagged through a later automatic touch-up.
 */
export async function upsertContentItems(input: {
  workflowId: number;
  taskId: number;
  tenantId: number;
  items: ContentWriterItem[];
  markAsRevised: boolean;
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
        ON CONFLICT (workflow_id, sequence) DO UPDATE
        SET
          content_json = EXCLUDED.content_json,
          status = CASE
            WHEN $6 THEN 'revised'
            ELSE content_items.status
          END,
          approval_status = 'pending',
          updated_at = NOW();
      `,
      [
        input.workflowId,
        input.taskId,
        input.tenantId,
        item.sequence,
        JSON.stringify(item),
        input.markAsRevised,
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
        approval_status,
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
        approval_status,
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
        approval_status = 'pending',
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
        approval_status,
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

/**
 * Marks one card revised (status) and un-signs it off (approval_status)
 * after its image or video (not caption -- applyContentItemRevision
 * already handles both of those for that path) was just revised, keyed by
 * (workflow_id, sequence) same as upsertContentItems. Content_items has no
 * image_json/video_json of its own (those live on
 * marketing_workflow_steps), so the image/video revision orchestration in
 * marketing-workflow.ts calls this directly after persisting the merged
 * asset array there. Also sets status (not just approval_status) so the
 * card's badge reads "แก้ไขแล้ว" the same way regardless of whether the
 * caption, image, or video was the part that actually changed.
 */
export async function resetContentItemApprovalStatus(
  workflowId: number,
  sequence: number,
): Promise<void> {
  await db.query(
    `
      UPDATE content_items
      SET
        status = 'revised',
        approval_status = 'pending',
        updated_at = NOW()
      WHERE workflow_id = $1
        AND sequence = $2;
    `,
    [workflowId, sequence],
  );
}

export async function approveContentItem(
  itemId: number,
): Promise<StoredContentItem> {
  const result = await db.query<ContentItemRow>(
    `
      UPDATE content_items
      SET
        approval_status = 'approved',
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
        approval_status,
        revision_note,
        created_at,
        updated_at;
    `,
    [itemId],
  );

  const row = result.rows[0];

  if (!row) {
    throw new Error(`Content item ${itemId} not found`);
  }

  return mapContentItemRow(row);
}

/**
 * True only when the workflow has at least one card and every card's
 * approval_status is 'approved' -- the trigger condition for
 * auto-completing the whole batch the same way the single "อนุมัติ" button
 * used to (see requestApproveAllContentItems in marketing-workflow.ts).
 */
export async function areAllContentItemsApproved(
  workflowId: number,
): Promise<boolean> {
  const result = await db.query<{
    total: string;
    approved: string;
  }>(
    `
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (
          WHERE approval_status = 'approved'
        ) AS approved
      FROM content_items
      WHERE workflow_id = $1;
    `,
    [workflowId],
  );

  const row = result.rows[0];

  if (!row) {
    return false;
  }

  const total = Number(row.total);
  const approved = Number(row.approved);

  return total > 0 && total === approved;
}
