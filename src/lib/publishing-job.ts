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

// Shared by publishing/post/route.ts's fan-out loop AND
// publishing/jobs/[id]/retry/route.ts -- one implementation of "call the
// right platform's API for this one channel" so retrying a failed job
// can never drift from what the original post attempt did.
export type PublishJobTarget = {
  platform: "facebook" | "instagram";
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

export { FacebookGraphError, InstagramGraphError };

export async function publishToChannel(
  target: PublishJobTarget,
): Promise<{ externalPostId: string }> {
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
  platform: "facebook" | "instagram",
  error: unknown,
): string {
  return error instanceof FacebookGraphError || error instanceof InstagramGraphError
    ? error.message
    : `Failed to post to ${platform === "instagram" ? "Instagram" : "Facebook"}`;
}
