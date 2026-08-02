import type { ContentStrategistStrategyBrief } from "@/lib/content-strategist";
import {
  getContentItemsForWorkflow,
  type ContentItemApprovalStatus,
  type ContentItemStatus,
} from "@/lib/content-items-store";
import type { ContentWriterOutput } from "@/lib/content-writer";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import {
  getMarketingWorkflowById,
  type StoredMarketingWorkflowStep,
} from "@/lib/marketing-workflow-store";
import type { VideoCreatorOutput } from "@/lib/video-creator";
import { db } from "@/lib/db";

export function getLatestCompletedStepOutput<T>(
  steps: StoredMarketingWorkflowStep[],
  employeeKey: string,
): { employeeName: string; output: T } | null {
  const completedSteps = steps.filter(
    (step) =>
      step.status === "completed" &&
      step.employeeKey === employeeKey &&
      typeof step.outputJson === "object" &&
      step.outputJson !== null,
  );

  const latest = completedSteps[completedSteps.length - 1];

  if (!latest) {
    return null;
  }

  const wrapped = latest.outputJson as { output?: T };

  if (!wrapped.output) {
    return null;
  }

  return { employeeName: latest.employeeName, output: wrapped.output };
}

export function getStrategyBrief(
  steps: StoredMarketingWorkflowStep[],
): ContentStrategistStrategyBrief | null {
  const completedSteps = steps.filter(
    (step) =>
      step.status === "completed" &&
      step.employeeKey === "content_strategist" &&
      typeof step.outputJson === "object" &&
      step.outputJson !== null,
  );

  const latest = completedSteps[completedSteps.length - 1];

  if (!latest) {
    return null;
  }

  const result = latest.outputJson as {
    strategyBrief?: ContentStrategistStrategyBrief;
  };

  return result.strategyBrief ?? null;
}

export type MarketingWorkflowContent = {
  contentWriter: { employeeName: string; output: ContentWriterOutput } | null;
  imageCreator: { employeeName: string; output: ImageCreatorOutput } | null;
  videoCreator: { employeeName: string; output: VideoCreatorOutput } | null;
  publishTarget: string | null;
};

/**
 * Strips internal AI-generation working detail from a MarketingWorkflowContent
 * before it ever reaches an Owner session's browser -- not just hides it from
 * render. Every field here is the literal prompt-engineering/handoff-note
 * payload passed between AI departments (imagePrompt, storyboard, camera
 * direction, funnel stage, etc.) or a raw internal job-title string
 * (employeeName), none of which an Owner needs to decide whether to approve
 * content. Keeps only what DownloadContentButton actually shows: title,
 * hook, caption, callToAction, format, sequence for content items; title,
 * visualConcept, aspectRatio, mood, imageUrl for image assets; title, videoConcept,
 * aspectRatio, durationSeconds, videoUrl for video assets.
 */
export function redactMarketingWorkflowContentForOwner(
  content: MarketingWorkflowContent,
): MarketingWorkflowContent {
  return {
    contentWriter: content.contentWriter
      ? {
          employeeName: "",
          output: {
            writingDirection: "",
            brandVoiceApproach: "",
            imageHandoffNotes: [],
            videoHandoffNotes: [],
            publisherReviewNotes: [],
            assumptions: [],
            missingInformation: [],
            contentItems: content.contentWriter.output.contentItems.map(
              (item) => ({
                sequence: item.sequence,
                title: item.title,
                format: item.format,
                hook: item.hook,
                caption: item.caption,
                callToAction: item.callToAction,
                funnelStage: "",
                contentPillar: "",
                imageDirection: null,
                videoDirection: null,
              }),
            ),
          },
        }
      : null,
    imageCreator: content.imageCreator
      ? {
          employeeName: "",
          output: {
            creativeDirection: "",
            publisherReviewNotes: [],
            assumptions: [],
            missingInformation: [],
            assets: content.imageCreator.output.assets.map((asset) => ({
              sequence: asset.sequence,
              contentSequence: asset.contentSequence,
              title: asset.title,
              visualConcept: asset.visualConcept,
              aspectRatio: asset.aspectRatio,
              mood: asset.mood,
              imageUrl: asset.imageUrl,
              objective: "",
              composition: "",
              subject: "",
              environment: "",
              cameraDirection: "",
              lighting: "",
              brandDirection: "",
              textOverlay: null,
              imagePrompt: "",
              negativePrompt: "",
              qualityChecklist: [],
            })),
          },
        }
      : null,
    videoCreator: content.videoCreator
      ? {
          employeeName: "",
          output: {
            creativeDirection: "",
            publisherReviewNotes: [],
            assumptions: [],
            missingInformation: [],
            assets: content.videoCreator.output.assets.map((asset) => ({
              sequence: asset.sequence,
              contentSequence: asset.contentSequence,
              title: asset.title,
              videoConcept: asset.videoConcept,
              aspectRatio: asset.aspectRatio,
              durationSeconds: asset.durationSeconds,
              videoUrl: asset.videoUrl,
              objective: "",
              format: "",
              openingHook: "",
              storyboard: [],
              audioDirection: "",
              editingDirection: "",
              callToAction: "",
              videoPrompt: "",
              negativePrompt: "",
              qualityChecklist: [],
            })),
          },
        }
      : null,
    // Marketing Workflow status/step language, not the publish channel
    // itself -- publishTarget is a plain business term (e.g. "Facebook
    // Page"), safe to keep.
    publishTarget: content.publishTarget,
  };
}

/**
 * Shared by /tasks/{id} (SSR) and /api/tasks/{id}/content (client fetch from
 * the chat's post-approve download card) -- both need the exact same
 * content-lookup so the file the Owner downloads never drifts between the
 * two surfaces.
 */
export async function getMarketingWorkflowContent(
  workflowId: number,
): Promise<MarketingWorkflowContent | null> {
  const workflowWithSteps = await getMarketingWorkflowById(workflowId);

  if (!workflowWithSteps) {
    return null;
  }

  const { steps } = workflowWithSteps;

  const contentWriterFromStep =
    getLatestCompletedStepOutput<ContentWriterOutput>(
      steps,
      "content_writer",
    );

  // content_items is the live, per-item-revisable source of truth --
  // downloads should reflect it, not the one-time step snapshot.
  const contentItems = await getContentItemsForWorkflow(workflowId);

  const contentWriter =
    contentItems.length > 0
      ? {
          employeeName:
            contentWriterFromStep?.employeeName ?? "Content Writer",
          output: {
            ...(contentWriterFromStep?.output ?? {
              writingDirection: "",
              brandVoiceApproach: "",
              imageHandoffNotes: [],
              videoHandoffNotes: [],
              publisherReviewNotes: [],
              assumptions: [],
              missingInformation: [],
            }),
            contentItems: contentItems.map(
              (item) => item.contentJson,
            ),
          },
        }
      : contentWriterFromStep;

  return {
    contentWriter,
    imageCreator: getLatestCompletedStepOutput<ImageCreatorOutput>(
      steps,
      "image_creator",
    ),
    videoCreator: getLatestCompletedStepOutput<VideoCreatorOutput>(
      steps,
      "video_creator",
    ),
    publishTarget: getStrategyBrief(steps)?.channelStrategy ?? null,
  };
}

export type OwnerContentCard = {
  itemId: number;
  sequence: number;
  approvalStatus: ContentItemApprovalStatus;
  contentStatus: ContentItemStatus;
  revisionNote: string | null;
  title: string;
  hook: string;
  caption: string;
  callToAction: string;
  image: {
    title: string;
    visualConcept: string;
    subject: string;
    composition: string;
    environment: string;
    aspectRatio: string;
    mood: string;
    imageUrl: string | null;
  } | null;
  video: {
    title: string;
    videoConcept: string;
    aspectRatio: string;
    durationSeconds: number;
    storyboard: {
      shot: number;
      durationSeconds: number;
      visual: string;
      action: string;
      narration: string | null;
      onScreenText: string | null;
    }[];
  } | null;
};

/**
 * One card per content_items row, combining its caption with whatever
 * image/video plan shares its sequence -- the per-card review flow
 * (Owner Mode redesign) shows caption+image+video as a single unit the
 * Owner approves/revises together, instead of one Approve/Reject pair for
 * the whole batch. Already redacted to Owner-safe fields (this is the
 * ONLY shape a Client Component should ever receive for this feature --
 * unlike MarketingWorkflowContent/redactMarketingWorkflowContentForOwner,
 * there is no raw variant of this function for an Admin surface to opt
 * out of redaction with, since the per-card review page is Owner-only).
 * Keeps: title/hook/caption/callToAction (content); title/visualConcept/
 * subject/composition/environment/aspectRatio/mood (image -- a superset of
 * what ImagePlanPreview shows elsewhere, since "what's actually in the
 * shot" is exactly what an Owner needs to confirm a revision landed, e.g.
 * a background-color change lands in `environment`, not `visualConcept`;
 * dropping cameraDirection/lighting/brandDirection/imagePrompt/
 * negativePrompt/qualityChecklist as genuine production/prompt-engineering
 * detail, not "what does the image show"); title/videoConcept/aspectRatio/
 * durationSeconds plus a narrative-only storyboard slice --
 * shot/duration/visual/action/narration/onScreenText, dropping
 * cameraDirection/motionDirection (production jargon, not needed to review
 * the story) -- so the Owner can actually review the video's story beat by
 * beat, not just a one-line summary.
 */
export async function getOwnerContentCards(
  workflowId: number,
): Promise<OwnerContentCard[]> {
  const workflowWithSteps =
    await getMarketingWorkflowById(workflowId);

  if (!workflowWithSteps) {
    return [];
  }

  const { steps } = workflowWithSteps;

  const contentItems =
    await getContentItemsForWorkflow(workflowId);

  const imageOutput =
    getLatestCompletedStepOutput<ImageCreatorOutput>(
      steps,
      "image_creator",
    )?.output ?? null;

  const videoOutput =
    getLatestCompletedStepOutput<VideoCreatorOutput>(
      steps,
      "video_creator",
    )?.output ?? null;

  return contentItems.map((item) => {
    const imageAsset = imageOutput?.assets.find(
      (asset) =>
        asset.contentSequence === item.sequence,
    );

    const videoAsset = videoOutput?.assets.find(
      (asset) =>
        asset.contentSequence === item.sequence,
    );

    return {
      itemId: item.id,
      sequence: item.sequence,
      approvalStatus: item.approvalStatus,
      contentStatus: item.status,
      revisionNote: item.revisionNote,
      title: item.contentJson.title,
      hook: item.contentJson.hook,
      caption: item.contentJson.caption,
      callToAction: item.contentJson.callToAction,
      image: imageAsset
        ? {
            title: imageAsset.title,
            visualConcept: imageAsset.visualConcept,
            subject: imageAsset.subject,
            composition: imageAsset.composition,
            environment: imageAsset.environment,
            aspectRatio: imageAsset.aspectRatio,
            mood: imageAsset.mood,
            imageUrl: imageAsset.imageUrl,
          }
        : null,
      video: videoAsset
        ? {
            title: videoAsset.title,
            videoConcept: videoAsset.videoConcept,
            aspectRatio: videoAsset.aspectRatio,
            durationSeconds: videoAsset.durationSeconds,
            storyboard: videoAsset.storyboard.map(
              (shot) => ({
                shot: shot.shot,
                durationSeconds: shot.durationSeconds,
                visual: shot.visual,
                action: shot.action,
                narration: shot.narration,
                onScreenText: shot.onScreenText,
              }),
            ),
          }
        : null,
    };
  });
}

export type TaskMarketingWorkflowRef = {
  id: number;
  status: string;
  error: string | null;
};

/**
 * Shared by /tasks/{id} (SSR) and /api/tasks/{id}/content -- same raw query
 * the page already ran, extracted so both call sites can't drift.
 */
export async function getMarketingWorkflowForTask(
  taskId: number,
): Promise<TaskMarketingWorkflowRef | null> {
  const result = await db.query<{
    id: string;
    status: string;
    error: string | null;
  }>(
    `
      SELECT id, status, error
      FROM marketing_workflows
      WHERE task_id = $1
      ORDER BY created_at DESC
      LIMIT 1;
    `,
    [taskId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  return {
    id: Number(row.id),
    status: row.status,
    error: row.error,
  };
}
