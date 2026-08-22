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
  queryCreatorInfo,
  TikTokContentError,
  uploadVideoChunks,
  waitForInboxVideoResolved,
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

export type PublishToChannelFn = (
  target: PublishJobTarget,
) => Promise<{ externalPostId: string }>;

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
): Promise<{ externalPostId: string }> {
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
): Promise<{ externalPostId: string }> {
  if (target.platform === "tiktok") {
    // TEMPORARY DIAGNOSTIC LOGGING (2026-09-03) -- root-causing the
    // recurring "The user did not authorize the scope required for
    // completing this request" error. Tags which of the 4 TikTok calls in
    // this branch actually threw (the error message alone is identical
    // regardless of which one failed) and dumps the full raw response
    // TikTok returned (already redacted of secrets by TikTokContentError's
    // own constructor) -- neither is captured anywhere today. Remove this
    // wrapper once the failing call + its error.code is confirmed.
    async function withDiagnosticLogging<T>(
      phase: string,
      fn: () => Promise<T>,
    ): Promise<T> {
      try {
        return await fn();
      } catch (error) {
        if (error instanceof TikTokContentError) {
          console.error(
            `[TEMP DIAGNOSTIC] TikTok call failed at phase "${phase}"`,
            JSON.stringify({
              phase,
              message: error.message,
              status: error.status,
              tiktokErrorCode: error.tiktokErrorCode,
              response: error.response,
            }),
          );
        }

        throw error;
      }
    }

    // TikTok requires this pre-check before every single post attempt,
    // not just at connect time -- see queryCreatorInfo's own comment.
    // Draft-to-inbox (video.upload scope) only in this phase: no
    // Direct Post, so nothing from creator_info's response (privacy
    // options, duet/stitch flags) is actually acted on here, but the call
    // itself is still mandatory.
    await withDiagnosticLogging("creator_info/query", () =>
      queryCreatorInfo(target.pageAccessToken),
    );

    const init = await withDiagnosticLogging("inbox/video/init", () =>
      initInboxVideoUpload({
        accessToken: target.pageAccessToken,
        videoSizeBytes: target.fileBuffer.byteLength,
      }),
    );

    if (!init.uploadUrl) {
      throw new TikTokContentError(
        "TikTok inbox video/init did not return an upload_url for FILE_UPLOAD",
        init,
      );
    }

    await withDiagnosticLogging("upload_chunks", () =>
      uploadVideoChunks({
        uploadUrl: init.uploadUrl!,
        fileBuffer: target.fileBuffer,
        mimeType: target.mimeType,
        chunkSize: init.chunkSize,
        totalChunkCount: init.totalChunkCount,
      }),
    );

    await withDiagnosticLogging("publish/status/fetch", () =>
      waitForInboxVideoResolved({
        accessToken: target.pageAccessToken,
        publishId: init.publishId,
      }),
    );

    // publish_id, not a real TikTok video id -- an inbox/draft upload has
    // no public video id until the creator actually posts it themselves
    // inside the TikTok app, which this app has no visibility into.
    return { externalPostId: init.publishId };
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

    return { externalPostId: published.id };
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

  return { externalPostId: result.id };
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

  return `Failed to post to ${platformLabel}`;
}
