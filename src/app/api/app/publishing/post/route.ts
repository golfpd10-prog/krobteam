import { NextRequest, NextResponse } from "next/server";

import { getAppUrl } from "@/lib/app-url";
import { getCurrentUser } from "@/lib/auth-session";
import { db } from "@/lib/db";
import {
  FacebookGraphError,
  postPhotoToPage,
  postVideoToPage,
} from "@/lib/facebook-graph";
import { convertImageToJpeg } from "@/lib/image-convert";
import {
  createMediaContainer,
  InstagramGraphError,
  publishMediaContainer,
  waitForContainerReady,
} from "@/lib/instagram-graph";
import { saveMediaFile } from "@/lib/media-storage";
import {
  assertTenantAccessible,
  TenantScopeError,
} from "@/lib/owner-scope";
import { decryptToken } from "@/lib/token-encryption";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Generous for a short App-Review demo clip; Graph API's own synchronous
// /videos upload limit is well above this anyway.
const MAX_FILE_SIZE = 50 * 1024 * 1024;

const IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

const VIDEO_MIME_TYPES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

type SocialAccountRow = {
  id: string;
  tenant_id: string;
  platform: "facebook" | "instagram";
  page_id: string;
  page_name: string;
  access_token_ciphertext: string;
  access_token_iv: string;
  status: "active" | "expiring_soon" | "inactive";
  expires_at: string | null;
};

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();

    const socialAccountId = Number(
      formData.get("socialAccountId"),
    );

    if (
      !Number.isInteger(socialAccountId) ||
      socialAccountId <= 0
    ) {
      return NextResponse.json(
        {
          error: "ต้องเลือกบัญชีที่เชื่อมต่อไว้",
        },
        { status: 400 },
      );
    }

    const accountResult =
      await db.query<SocialAccountRow>(
        `
          SELECT
            id, tenant_id, platform, page_id, page_name,
            access_token_ciphertext, access_token_iv,
            status, expires_at
          FROM social_accounts
          WHERE id = $1;
        `,
        [socialAccountId],
      );

    const account = accountResult.rows[0];

    if (!account) {
      return NextResponse.json(
        {
          error: "ไม่พบบัญชีที่เชื่อมต่อไว้",
        },
        { status: 404 },
      );
    }

    try {
      await assertTenantAccessible(
        Number(account.tenant_id),
      );
    } catch (scopeError) {
      if (scopeError instanceof TenantScopeError) {
        return NextResponse.json(
          { error: scopeError.message },
          { status: scopeError.status },
        );
      }

      throw scopeError;
    }

    // Checked live, not just trusting the stored status flag -- the daily
    // sweep (check-token-expiry) runs once a day, so a token that expired
    // in the last 24h might still say 'active' here. Blocking before
    // touching the token at all (never even decrypts it) means an expired
    // credential is never handed to postPhotoToPage/postVideoToPage.
    const isPastExpiry =
      account.expires_at !== null &&
      new Date(account.expires_at).getTime() <=
        Date.now();

    if (account.status === "inactive" || isPastExpiry) {
      return NextResponse.json(
        {
          error: `Page "${account.page_name}"'s connection has expired. Please reconnect before posting.`,
        },
        { status: 409 },
      );
    }

    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 },
      );
    }

    const fileEntry = formData.get("file");

    if (!(fileEntry instanceof File)) {
      return NextResponse.json(
        { error: "กรุณาเลือกไฟล์รูปหรือวิดีโอ" },
        { status: 400 },
      );
    }

    if (fileEntry.size === 0) {
      return NextResponse.json(
        { error: "ไฟล์ไม่มีข้อมูล" },
        { status: 400 },
      );
    }

    if (fileEntry.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: "File size must not exceed 50 MB" },
        { status: 400 },
      );
    }

    const mimeType = fileEntry.type;
    const isImage = IMAGE_MIME_TYPES.has(mimeType);
    const isVideo = VIDEO_MIME_TYPES.has(mimeType);

    if (!isImage && !isVideo) {
      return NextResponse.json(
        {
          error:
            "Only image (jpg/png/gif/webp) or video (mp4/mov/webm) files are supported",
        },
        { status: 400 },
      );
    }

    const captionEntry = formData.get("caption");
    const caption =
      typeof captionEntry === "string"
        ? captionEntry.trim()
        : "";

    const arrayBuffer = await fileEntry.arrayBuffer();
    let fileBuffer: Buffer = Buffer.from(arrayBuffer);
    let fileName = fileEntry.name;
    let effectiveMimeType = mimeType;

    // Instagram's content-publishing endpoint only accepts JPEG for
    // image_url (confirmed against Meta's own docs, 2026-08-17) --
    // Studio's own generated images are PNG (gpt-image-2's output
    // format), so convert here rather than let every non-JPEG post fail
    // with an opaque Instagram-side error. Facebook is untouched --
    // postPhotoToPage already accepts any of IMAGE_MIME_TYPES as-is.
    if (
      account.platform === "instagram" &&
      isImage &&
      mimeType !== "image/jpeg"
    ) {
      fileBuffer = await convertImageToJpeg(fileBuffer);
      fileName = fileName.replace(/\.[^.]+$/, "") + ".jpg";
      effectiveMimeType = "image/jpeg";
    }

    const savedMedia = await saveMediaFile({
      subdirectory: `publishing/${account.tenant_id}`,
      filename: fileName,
      data: fileBuffer,
    });

    const pageAccessToken = decryptToken(
      account.access_token_ciphertext,
      account.access_token_iv,
    );

    // Instagram fetches media itself from a URL it can reach (unlike
    // Facebook's direct multipart byte upload) -- must be absolute, see
    // getAppUrl's own comment for why request.url can't be used directly
    // in prod (same requirement Kling's Elements feature had building
    // Story mode, src/lib/kling-video-creator.ts).
    const absoluteMediaUrl = `${getAppUrl(request)}${savedMedia.url}`;

    const jobInsert = await db.query<{ id: string }>(
      `
        INSERT INTO publishing_jobs (
          tenant_id, social_account_id, caption, media_url,
          media_type, status, created_by
        )
        VALUES ($1, $2, $3, $4, $5, 'pending', $6)
        RETURNING id;
      `,
      [
        account.tenant_id,
        account.id,
        caption || null,
        savedMedia.url,
        isVideo ? "video" : "image",
        user.id,
      ],
    );

    const jobId = jobInsert.rows[0]?.id;

    try {
      let externalPostId: string;

      if (account.platform === "instagram") {
        // container -> poll until FINISHED -> publish. Reverse-
        // engineering-adjacent territory even though every endpoint here
        // was confirmed against real (accessible) Meta docs, not
        // discovered by trial-and-error (see instagram-graph.ts's own
        // comment) -- still logged loudly on failure, same discipline as
        // this project's actually-reverse-engineered integrations
        // (Kling, Lazada).
        const container = await createMediaContainer(
          isVideo
            ? {
                igUserId: account.page_id,
                accessToken: pageAccessToken,
                caption,
                kind: "video",
                videoUrl: absoluteMediaUrl,
              }
            : {
                igUserId: account.page_id,
                accessToken: pageAccessToken,
                caption,
                kind: "image",
                imageUrl: absoluteMediaUrl,
              },
        ).catch((error) => {
          console.error(
            "publishing post: Instagram container creation failed",
            JSON.stringify({
              accountId: account.id,
              absoluteMediaUrl,
              isVideo,
              error: String(error),
            }),
          );
          throw error;
        });

        await waitForContainerReady(container.id, pageAccessToken);

        const published = await publishMediaContainer({
          igUserId: account.page_id,
          accessToken: pageAccessToken,
          creationId: container.id,
        });

        externalPostId = published.id;
      } else {
        const result = isVideo
          ? await postVideoToPage({
              pageId: account.page_id,
              pageAccessToken,
              fileBuffer,
              fileName,
              mimeType: effectiveMimeType,
              caption,
            })
          : await postPhotoToPage({
              pageId: account.page_id,
              pageAccessToken,
              fileBuffer,
              fileName,
              mimeType: effectiveMimeType,
              caption,
            });

        externalPostId = result.id;
      }

      await db.query(
        `
          UPDATE publishing_jobs
          SET status = 'posted', facebook_post_id = $1, posted_at = NOW()
          WHERE id = $2;
        `,
        [externalPostId, jobId],
      );

      return NextResponse.json(
        {
          ok: true,
          facebookPostId: externalPostId,
          jobId: Number(jobId),
          mediaUrl: savedMedia.url,
        },
        { status: 201 },
      );
    } catch (postError) {
      const message =
        postError instanceof FacebookGraphError ||
        postError instanceof InstagramGraphError
          ? postError.message
          : `Failed to post to ${account.platform === "instagram" ? "Instagram" : "Facebook"}`;

      await db.query(
        `
          UPDATE publishing_jobs
          SET status = 'failed', error_message = $1
          WHERE id = $2;
        `,
        [message, jobId],
      );

      return NextResponse.json(
        { error: message },
        { status: 502 },
      );
    }
  } catch (error) {
    console.error(
      "Publishing post failed:",
      error,
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "An error occurred while posting",
      },
      { status: 500 },
    );
  }
}
