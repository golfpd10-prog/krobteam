import type { ContentStrategistStrategyBrief } from "@/lib/content-strategist";
import { getContentItemsForWorkflow } from "@/lib/content-items-store";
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
 * visualConcept, aspectRatio, mood for image assets; title, videoConcept,
 * aspectRatio, durationSeconds for video assets.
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
