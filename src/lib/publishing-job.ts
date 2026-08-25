import {
  FacebookGraphError,
  postPhotoToPage,
  postVideoToPage,
} from "@/lib/facebook-graph";
import {
  createMediaContainer,
  InstagramGraphError,
  publishMediaContainer,
  waitForContainerReady,
} from "@/lib/instagram-graph";
import {
  initInboxVideoUpload,
  TikTokContentError,
  uploadVideoChunks,
} from "@/lib/tiktok-content";

// Shared by publishing/post/route.ts's fan-out loop AND
// publishing/jobs/[id]/retry/route.ts -- one implementation of "call the
// right platform's API for this one channel" so retrying a failed job
// can never drift from what the original post attempt did.
export type PublishJobTarget = {
  platform: "facebook" | "instagram" | "tiktok";
  pageId: string;
  pageAccessToken: string;
  caption: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  isVideo: boolean;
  // Instagram fetches media itself from a URL it can reach (unlike
  // Facebook's direct multipart byte upload) -- unused for platform ===
  // "facebook".
  absoluteMediaUrl: string;
};

export { FacebookGraphError, InstagramGraphError, TikTokContentError };

// TikTok Content async processing (2026-09-03): a "processing" outcome
// means the chunk upload itself succeeded and TikTok issued a
// publish_id, but TikTok has not yet reported a terminal result --
// distinct from "posted", which every OTHER caller (Facebook, Instagram)
// still returns synchronously, unchanged. Callers must handle both
// branches; see publishing/post/route.ts and publishing/jobs/[id]/
// retry/route.ts for how each maps to a publishing_jobs row.
export type PublishToChannelResult =
  | { outcome: "posted"; externalPostId: string }
  | { outcome: "processing"; providerJobId: string };

export type PublishToChannelFn = (
  target: PublishJobTarget,
) => Promise<PublishToChannelResult>;

// Agenda CMO auto-publish worker, Round 1 testability seam (2026-08-22) --
// no worker code exists yet to use this; this exists so the worker's own
// tests (a later round) can swap in a mock and assert on call counts/
// arguments without ever reaching Meta's real API, matching the "mock
// provider only, everywhere" testing requirement. `publishToChannel`
// itself is untouched as far as every EXISTING caller (publishing/post/
// route.ts, publishing/jobs/[id]/retry/route.ts) is concerned -- it's
// still the same named export, same signature, same real behavior by
// default. Only `__setPublishToChannelForTesting` (below) can change
// what it does, and only a test would ever call that.
let activePublishToChannel: PublishToChannelFn = realPublishToChannel;

export function publishToChannel(
  target: PublishJobTarget,
): Promise<PublishToChannelResult> {
  return activePublishToChannel(target);
}

// Test-only escape hatch. Pass a mock implementation to redirect every
// subsequent publishToChannel() call to it; pass null/undefined to
// restore the real implementation. Deliberately named with a `__` prefix
// and `ForTesting` suffix so it's unmistakable in a diff/review that this
// is not part of the real publish path.
export function __setPublishToChannelForTesting(
  fn: PublishToChannelFn | null | undefined,
): void {
  activePublishToChannel = fn ?? realPublishToChannel;
}

async function realPublishToChannel(
  target: PublishJobTarget,
): Promise<PublishToChannelResult> {
  if (target.platform === "tiktok") {
    // Root-caused 2026-09-03: this branch used to call queryCreatorInfo()
    // unconditionally first, on the mistaken assumption (this comment's
    // own prior version) that TikTok requires it before every post
    // attempt. It doesn't, for this flow -- confirmed against TikTok's own
    // docs: creator_info/query is scoped to video.publish (it renders the
    // Direct Post "Export to TikTok" privacy-options screen) and TikTok's
    // own draft-to-inbox guide never calls it at all, going straight to
    // video/init. This app only ever holds video.upload scope (draft-to-
    // inbox only, no Direct Post), so that call was guaranteed to fail
    // scope_not_authorized on literally every attempt, regardless of
    // consent or reconnecting -- confirmed via temporary diagnostic
    // logging against a real failing request (removed once confirmed; see
    // git history for that commit if this ever needs re-diagnosing).
    // queryCreatorInfo() itself is kept in tiktok-content.ts, unused here,
    // for a future Direct Post (video.publish) flow.
    const init = await initInboxVideoUpload({
      accessToken: target.pageAccessToken,
      videoSizeBytes: target.fileBuffer.byteLength,
    });

    if (!init.uploadUrl) {
      throw new TikTokContentError(
        "TikTok inbox video/init did not return an upload_url for FILE_UPLOAD",
        init,
      );
    }

    await uploadVideoChunks({
      uploadUrl: init.uploadUrl,
      fileBuffer: target.fileBuffer,
      mimeType: target.mimeType,
      chunkSize: init.chunkSize,
      totalChunkCount: init.totalChunkCount,
    });

    // Does NOT wait for TikTok to finish processing the upload -- that
    // used to be a blocking 60s poll loop here (waitForInboxVideoResolved,
    // removed) that timed out on a real upload TikTok simply took longer
    // than 60s to process (it succeeded moments later regardless). The
    // chunk upload succeeding IS the definitive outcome of this HTTP
    // request; the caller (publishing/post/route.ts) records this as
    // publishing_jobs.status='processing' and returns immediately.
    // poll-tiktok-processing-cron.sh resolves it to posted/failed/
    // needs_review asynchronously from here.
    return { outcome: "processing", providerJobId: init.publishId };
  }

  if (target.platform === "instagram") {
    // container -> poll until FINISHED -> publish. Reverse-engineering-
    // adjacent territory even though every endpoint here was confirmed
    // against real (accessible) Meta docs, not discovered by trial-and-
    // error (see instagram-graph.ts's own comment) -- still logged
    // loudly on failure.
    const container = await createMediaContainer(
      target.isVideo
        ? {
            igUserId: target.pageId,
            accessToken: target.pageAccessToken,
            caption: target.caption,
            kind: "video",
            videoUrl: target.absoluteMediaUrl,
          }
        : {
            igUserId: target.pageId,
            accessToken: target.pageAccessToken,
            caption: target.caption,
            kind: "image",
            imageUrl: target.absoluteMediaUrl,
          },
    ).catch((error) => {
      console.error(
        "publishToChannel: Instagram container creation failed",
        JSON.stringify({
          pageId: target.pageId,
          absoluteMediaUrl: target.absoluteMediaUrl,
          isVideo: target.isVideo,
          error: String(error),
        }),
      );
      throw error;
    });

    await waitForContainerReady(container.id, target.pageAccessToken);

    const published = await publishMediaContainer({
      igUserId: target.pageId,
      accessToken: target.pageAccessToken,
      creationId: container.id,
    });

    return { outcome: "posted", externalPostId: published.id };
  }

  const result = target.isVideo
    ? await postVideoToPage({
        pageId: target.pageId,
        pageAccessToken: target.pageAccessToken,
        fileBuffer: target.fileBuffer,
        fileName: target.fileName,
        mimeType: target.mimeType,
        caption: target.caption,
      })
    : await postPhotoToPage({
        pageId: target.pageId,
        pageAccessToken: target.pageAccessToken,
        fileBuffer: target.fileBuffer,
        fileName: target.fileName,
        mimeType: target.mimeType,
        caption: target.caption,
      });

  return { outcome: "posted", externalPostId: result.id };
}

export function describePublishError(
  platform: "facebook" | "instagram" | "tiktok",
  error: unknown,
): string {
  if (
    error instanceof FacebookGraphError ||
    error instanceof InstagramGraphError ||
    error instanceof TikTokContentError
  ) {
    return error.message;
  }

  const platformLabel =
    platform === "instagram"
      ? "Instagram"
      : platform === "tiktok"
        ? "TikTok"
        : "Facebook";

  return `โพสต์ไปยัง ${platformLabel} ไม่สำเร็จ`;
}
