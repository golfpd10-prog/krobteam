"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import ConfirmDialog from "@/components/studio/ConfirmDialog";

type StudioAsset = {
  id: number;
  type: "image" | "video";
  fileUrl: string;
  promptUsed: string | null;
  // Has this asset ever actually gone out via a real post (see
  // post_groups.studio_asset_id) -- badged in the picker below, not
  // hidden, since reusing an already-posted asset is a legitimate thing
  // to want (a different channel, a follow-up campaign, etc.).
  posted: boolean;
  // Item #1 (2026-08-19): has it been queued via "ตั้งเวลา" (a pending
  // bookmark, studio_scheduled_posts.studio_asset_id -- not an actual
  // publish, see that table's own comment). Also just a badge, not a
  // filter -- an asset can be both scheduled and (separately) posted.
  scheduled: boolean;
};

type StudioProduct = {
  id: number;
  name: string;
  description: string | null;
};

type SocialAccount = {
  id: number;
  platform: "facebook" | "instagram" | "tiktok";
  pageId: string;
  pageName: string;
  // Round 4 (2026-08-25): shown in the schedule consent dialog's
  // per-channel summary. The accounts endpoint already excludes
  // 'inactive' entirely (never pickable at all), so this is only ever
  // 'active' or 'expiring_soon' here.
  status: "active" | "expiring_soon";
};

type JobResult = {
  socialAccountId: number;
  jobId: number | null;
  platform: "facebook" | "instagram" | "tiktok" | null;
  pageName: string | null;
  // "in_progress" (2026-08-20 corrective audit fix): only ever appears on
  // a REPLAY response (see publishing/post/route.ts's buildReplayResponse)
  // -- a job the server found still 'pending' (never actually attempted,
  // most often a crash-orphaned row) or 'retrying' (a concurrent retry is
  // already in flight for it).
  // "processing" (2026-09-03): TikTok only. The synchronous fan-out DOES
  // produce this one directly (not just on replay) -- chunk upload
  // succeeded and TikTok issued a publish_id, but TikTok itself hasn't
  // confirmed a terminal outcome yet (its own processing/moderation can
  // take anywhere from seconds to hours). poll-tiktok-processing-cron.sh
  // resolves this asynchronously to posted/failed/needs_review; this page
  // only shows whatever the DB says as of the last load/refresh, same as
  // every other status here.
  status: "posted" | "failed" | "in_progress" | "processing";
  externalPostId?: string;
  error?: string;
};

type PostResult =
  | { status: "idle" }
  | { status: "posting" }
  // "success" here means the request completed, not that every channel
  // posted -- jobs[] carries the real per-channel outcome (partial
  // success is a normal, expected shape, not an edge case; see
  // publishing/post/route.ts's fan-out comment).
  | { status: "done"; jobs: JobResult[] }
  | { status: "error"; message: string };

type ScheduleResult =
  | { status: "idle" }
  | { status: "scheduling" }
  | { status: "success" }
  | { status: "error"; message: string };

// Caps the longest side at 1568px and re-encodes as JPEG before
// base64-encoding a freshly-picked file for /api/app/studio/caption's
// vision path -- OpenAI downscales internally anyway (shortest side to
// 768px, capped at 2048x2048), so uploading a full-resolution phone photo
// (often 10-20MB+) wastes bandwidth/latency for zero quality benefit.
// Re-encoding as JPEG regardless of source format is fine here (a caption
// read, not a pixel-perfect QA check) and keeps the payload predictably
// small. Only called for an image uploadedFile -- see
// handleSuggestCaption, which never calls this for a video.
const MAX_VISION_IMAGE_DIMENSION = 1568;

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsDataURL(blob);
  });
}

async function resizeImageFileToBase64(
  file: File,
): Promise<{ imageBase64: string; mimeType: string }> {
  const bitmap = await createImageBitmap(file);

  try {
    const scale = Math.min(
      1,
      MAX_VISION_IMAGE_DIMENSION / Math.max(bitmap.width, bitmap.height),
    );
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");

    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }

    ctx.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );

    if (!blob) {
      throw new Error("Failed to encode resized image");
    }

    return { imageBase64: await blobToBase64(blob), mimeType: "image/jpeg" };
  } finally {
    bitmap.close();
  }
}

async function fileFromMediaUrl(
  fileUrl: string,
  filename: string,
): Promise<File> {
  const response = await fetch(fileUrl);
  const blob = await response.blob();
  return new File([blob], filename, {
    type: blob.type || "image/png",
  });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds: number): string {
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  const remainingSeconds = whole % 60;
  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

// Item #3 (2026-08-20 audit pass): the exact IANA zone name alone
// ("Asia/Bangkok") doesn't tell a non-technical reader the actual UTC
// offset -- this pairs it with a "+7"/"-4:30"-style offset computed FROM
// the specific instant being scheduled (not just "now"), so a zone that
// does observe DST (Thailand doesn't, but the code makes no
// Thailand-only assumption) shows the correct offset for that particular
// date rather than whatever offset happens to be in effect today.
function formatTimezoneLabel(atDate: Date): string {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "shortOffset",
  }).formatToParts(atDate);
  const offsetPart = parts.find((part) => part.type === "timeZoneName");
  const offset = offsetPart ? offsetPart.value.replace("GMT", "UTC") : "";
  return offset ? `${timeZone} (${offset})` : timeZone;
}

// datetime-local's value/min/max attributes are local wall-clock strings
// with no timezone info attached (the browser interprets them in the
// user's own OS timezone) -- Date's own toISOString() would wrongly
// convert to UTC first, silently shifting what shows in the field. This
// formats the LOCAL wall-clock time instead, which is what the input
// element actually expects.
function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// "validate times too soon to realistically process" -- there's no
// auto-publish worker yet (explicitly out of scope this round, see the
// Schedule confirm dialog's own description text), so nothing actually
// processes a scheduled post automatically today; this lead time exists
// so the UI doesn't accept a nonsensical "in the past" or "30 seconds
// from now" value ahead of that future worker, not because anything
// currently races against it.
const MIN_SCHEDULE_LEAD_MINUTES = 5;

function validateScheduledAt(
  scheduledAtValue: string,
  now: Date,
): string | null {
  if (!scheduledAtValue) {
    return null;
  }

  const target = new Date(scheduledAtValue);

  if (Number.isNaN(target.getTime())) {
    return "รูปแบบวันเวลาไม่ถูกต้อง";
  }

  if (target.getTime() < now.getTime()) {
    return "เลือกเวลาที่ยังไม่ผ่านไปแล้ว";
  }

  const minutesFromNow = (target.getTime() - now.getTime()) / 60000;

  if (minutesFromNow < MIN_SCHEDULE_LEAD_MINUTES) {
    return `เลือกเวลาที่ห่างจากตอนนี้อย่างน้อย ${MIN_SCHEDULE_LEAD_MINUTES} นาที`;
  }

  return null;
}

function simplifyAspectRatio(width: number, height: number): string {
  function gcd(a: number, b: number): number {
    return b === 0 ? a : gcd(b, a % b);
  }
  const divisor = gcd(width, height) || 1;
  return `${width / divisor}:${height / divisor}`;
}

// Item #2 of the Studio -> Post audit (2026-08-20): a single, larger
// preview that works for either a picked library asset OR a freshly
// uploaded file, replacing the old tiny (w-32) upload-only thumbnail --
// so the Owner can actually verify the right file was chosen before
// posting/scheduling, regardless of which of the two selection paths they
// used. Deliberately reads dimensions/duration/file size off the media
// element itself (onLoadedMetadata / a same-origin HEAD request) instead
// of a new DB column -- studio_assets has no width/height/duration/size
// columns today, and this needs none: the browser already has to load
// the media to show it.
function SelectedAssetPreview({
  fileUrl,
  fileName,
  mediaType,
  fileSizeBytes,
  posted,
  scheduled,
  onRemove,
}: {
  fileUrl: string;
  fileName: string;
  mediaType: "image" | "video";
  // Pass null when the caller doesn't already know the size synchronously
  // (a library asset -- see the internal HEAD-fetch below); a freshly
  // uploaded File always knows its own size, so callers pass file.size
  // directly and the internal fetch below never fires.
  fileSizeBytes: number | null;
  posted?: boolean;
  scheduled?: boolean;
  onRemove: () => void;
}) {
  // Callers key this component by fileUrl (see both call sites below) --
  // a different file picked means React remounts a fresh instance, so
  // dimensions/duration/fetchedFileSizeBytes all naturally start over as
  // null with no reset effect needed (avoids the react-hooks/
  // set-state-in-effect rule, which -- correctly -- flags a synchronous
  // setState at an effect's top level as a smell; remounting via key is
  // the idiomatic way to reset a subtree's own state instead).
  const [dimensions, setDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [durationSeconds, setDurationSeconds] = useState<number | null>(null);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [fetchedFileSizeBytes, setFetchedFileSizeBytes] = useState<
    number | null
  >(null);

  useEffect(() => {
    if (fileSizeBytes !== null) {
      return;
    }

    let isCancelled = false;

    fetch(fileUrl, { method: "HEAD" })
      .then((response) => {
        if (isCancelled) return;
        const contentLength = response.headers.get("content-length");
        setFetchedFileSizeBytes(contentLength ? Number(contentLength) : null);
      })
      .catch(() => {
        if (!isCancelled) setFetchedFileSizeBytes(null);
      });

    return () => {
      isCancelled = true;
    };
  }, [fileUrl, fileSizeBytes]);

  const resolvedFileSizeBytes = fileSizeBytes ?? fetchedFileSizeBytes;

  const metadataParts: string[] = [fileName];
  if (resolvedFileSizeBytes !== null)
    metadataParts.push(formatFileSize(resolvedFileSizeBytes));
  if (dimensions) {
    metadataParts.push(`${dimensions.width}×${dimensions.height}`);
    metadataParts.push(simplifyAspectRatio(dimensions.width, dimensions.height));
  }
  if (durationSeconds !== null) metadataParts.push(formatDuration(durationSeconds));

  return (
    <div className="mb-4 flex flex-wrap items-start gap-3 rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] p-3">
      <button
        type="button"
        onClick={() => setIsLightboxOpen(true)}
        aria-label={`Enlarge preview of ${fileName}`}
        className="flex h-40 w-40 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-[#DFE5F3] bg-white sm:h-56 sm:w-56"
      >
        {mediaType === "video" ? (
          <video
            src={fileUrl}
            preload="metadata"
            muted
            className="h-full w-full object-contain"
            onLoadedMetadata={(event) => {
              const video = event.currentTarget;
              setDurationSeconds(video.duration);
              setDimensions({
                width: video.videoWidth,
                height: video.videoHeight,
              });
            }}
          />
        ) : (
          <img
            src={fileUrl}
            alt={`Preview of ${fileName}`}
            className="h-full w-full object-contain"
            onLoad={(event) => {
              const img = event.currentTarget;
              setDimensions({
                width: img.naturalWidth,
                height: img.naturalHeight,
              });
            }}
          />
        )}
      </button>

      <div className="min-w-[160px] flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          {posted && (
            <span className="rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
              โพสแล้ว
            </span>
          )}
          {scheduled && (
            <span className="rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
              ตั้งเวลาแล้ว
            </span>
          )}
        </div>

        <p className="break-all text-[12.5px] text-[#101936]">
          {metadataParts.join(" · ")}
        </p>

        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setIsLightboxOpen(true)}
            className="min-h-11 rounded-[10px] border border-[#DFE5F3] px-3 text-[12px] font-semibold text-[#146BFF]"
          >
            ดูขนาดเต็ม
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="min-h-11 rounded-[10px] border border-[#DFE5F3] px-3 text-[12px] font-semibold text-[#D03B3B]"
          >
            ลบตัวเลือกนี้
          </button>
        </div>
      </div>

      {isLightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Full-size preview of ${fileName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setIsLightboxOpen(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setIsLightboxOpen(false);
          }}
        >
          {mediaType === "video" ? (
            <video
              src={fileUrl}
              controls
              autoPlay
              className="max-h-full max-w-full"
              onClick={(event) => event.stopPropagation()}
            />
          ) : (
            <img
              src={fileUrl}
              alt={`Full-size preview of ${fileName}`}
              className="max-h-full max-w-full object-contain"
              onClick={(event) => event.stopPropagation()}
            />
          )}

          <button
            type="button"
            onClick={() => setIsLightboxOpen(false)}
            aria-label="Close full-size preview"
            className="absolute right-4 top-4 min-h-11 min-w-11 rounded-full bg-white/90 text-[13px] font-semibold text-[#101936]"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

// Idempotency key lifecycle (2026-08-20 corrective audit): a key is no
// longer minted fresh on every confirm-dialog open. It's tied to a
// "pending operation" -- created the first time a given payload is ready
// to send, reused across a dialog close/reopen with the SAME payload
// (covers the "ambiguous timeout -> reopen -> confirm again" gap: no
// response received means we genuinely don't know if the server already
// processed it, so resending under a NEW key could double-post), and only
// replaced once the payload actually changes (different asset, caption,
// channels, mode, or -- for Schedule -- product/time) or the prior
// operation reached a DEFINITIVE outcome (any real HTTP response,
// success or failure) or expired.
//
// Persisted to sessionStorage, not React state alone, specifically so a
// same-tab page refresh during an ambiguous window doesn't hand out a
// fresh key -- reopening the dialog with the identical payload after a
// refresh still recovers and reuses the same key. sessionStorage (not
// localStorage) because a pending operation should never outlive the
// browser tab/session. Never holds a token, caption text, or file bytes
// -- only the key itself (a random UUID, meaningless without the backend
// row it maps to) and a signature derived from field identities
// (sorted account ids, asset id or file name+size, product id,
// scheduled time) purely to detect "is this still the same action."
type PendingOperationType = "post" | "schedule";

type PendingOperation = {
  key: string;
  payloadSignature: string;
  expiresAt: number;
};

// 2026-08-21 corrective audit: raised from 15 minutes to 24 hours. The
// single named constant below is the one place this value is ever
// defined -- every read of a pending operation goes through
// readPendingOperation()'s own expiry check, so there is nothing else to
// keep in sync. Not sourced from an env var: this is a pure client-side
// UX timing value with no server-side counterpart to stay consistent
// with, so a runtime-configurable env/DB setting would be infrastructure
// out of proportion to what it's for -- if that changes (e.g. a product
// need to tune it per-tenant), moving this one constant to a config
// source is a small, isolated change.
//
// Why 24h and not something shorter: the backend UNIQUE constraint is
// what actually enforces correctness (see preparePostGroupAndJobs) --
// this TTL only decides how long the CLIENT keeps offering to reuse a
// key for an operation whose outcome it never learned. Reusing a stale
// key is always safe (worst case: a correct replay, or a 409 the user
// already knows how to react to); the risk profile is entirely on the
// other side -- expiring too soon and minting a fresh key while the
// original request is still genuinely in flight at the provider. Given
// this route's own crash-window analysis (silent-loss, not duplication,
// is the dominant risk -- see the transaction-boundary writeup), a long
// TTL costs nothing here. In practice sessionStorage itself is cleared
// the moment the tab closes, so 24h is a ceiling for "tab stays open
// across a long outage," not a typical lifetime.
const PENDING_OPERATION_TTL_MS = 24 * 60 * 60 * 1000;

// HTTP status codes that mean "the server could not give a definitive
// answer right now" -- a real response WAS received (so this is distinct
// from the network-throw/no-response case handled separately below), but
// none of these confirm whether the operation was actually carried out:
// 408 (server gave up waiting mid-request), 425 (kept for
// forward-compatibility -- nothing in this codebase emits it today), 429
// (rejected before or during processing, ambiguous which), and
// 500/502/503/504 (the server or a gateway in front of it failed, quite
// possibly AFTER the database work already committed -- see
// preparePostGroupAndJobs's transaction boundary). Every other status
// (2xx, and every other 4xx: 400 validation, 401/403 auth, 404 not
// found, 409 idempotency conflict) is treated as definitive -- the
// server finished processing and is telling us the real outcome.
const RETRIABLE_HTTP_STATUS_CODES = new Set([408, 425, 429, 500, 502, 503, 504]);

function pendingOperationStorageKey(
  tenantId: number,
  operationType: PendingOperationType,
): string {
  return `studio-post-pending-op:${tenantId}:${operationType}`;
}

function readPendingOperation(
  tenantId: number,
  operationType: PendingOperationType,
): PendingOperation | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.sessionStorage.getItem(
      pendingOperationStorageKey(tenantId, operationType),
    );
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<PendingOperation>;
    if (
      typeof parsed.key !== "string" ||
      typeof parsed.payloadSignature !== "string" ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }

    if (parsed.expiresAt <= Date.now()) {
      window.sessionStorage.removeItem(
        pendingOperationStorageKey(tenantId, operationType),
      );
      return null;
    }

    return parsed as PendingOperation;
  } catch {
    return null;
  }
}

function writePendingOperation(
  tenantId: number,
  operationType: PendingOperationType,
  operation: PendingOperation,
): void {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      pendingOperationStorageKey(tenantId, operationType),
      JSON.stringify(operation),
    );
  } catch {
    // sessionStorage can throw (quota, Safari private-browsing) -- the
    // key returned to the caller still works for THIS attempt via React
    // state, it just won't survive a refresh. Never worth failing the
    // actual post/schedule action over.
  }
}

function clearPendingOperation(
  tenantId: number,
  operationType: PendingOperationType,
): void {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.removeItem(
      pendingOperationStorageKey(tenantId, operationType),
    );
  } catch {
    // ignore
  }
}

// Reuses a stored pending operation's key only when it's unexpired AND
// was created for this EXACT payload signature; otherwise mints a fresh
// key/operation. Called at dialog-open time (the moment the payload is
// first "ready to send"), not on every render.
function resolveIdempotencyKey(
  tenantId: number,
  operationType: PendingOperationType,
  payloadSignature: string,
): string {
  const existing = readPendingOperation(tenantId, operationType);

  if (existing && existing.payloadSignature === payloadSignature) {
    return existing.key;
  }

  const key = crypto.randomUUID();
  writePendingOperation(tenantId, operationType, {
    key,
    payloadSignature,
    expiresAt: Date.now() + PENDING_OPERATION_TTL_MS,
  });
  return key;
}

function buildPostPayloadSignature(input: {
  selectedAccountIds: number[];
  caption: string;
  studioAssetId: number | null;
  uploadedFile: File | null;
}): string {
  return JSON.stringify({
    mode: "post",
    accountIds: [...input.selectedAccountIds].sort((a, b) => a - b),
    caption: input.caption,
    studioAssetId: input.studioAssetId,
    // A freshly uploaded File object can't survive a page refresh -- name
    // + size is the same proxy the BACKEND already uses for its own
    // payload_hash (see publishing/post/route.ts), so re-picking the
    // identical file after a refresh still produces a matching signature.
    uploadedFile: input.uploadedFile
      ? { name: input.uploadedFile.name, size: input.uploadedFile.size }
      : null,
  });
}

function buildSchedulePayloadSignature(input: {
  selectedAccountIds: number[];
  caption: string;
  studioAssetId: number | null;
  uploadedFile: File | null;
  studioProductId: number | null;
  scheduledAt: string;
}): string {
  return JSON.stringify({
    mode: "schedule",
    accountIds: [...input.selectedAccountIds].sort((a, b) => a - b),
    caption: input.caption,
    studioAssetId: input.studioAssetId,
    uploadedFile: input.uploadedFile
      ? { name: input.uploadedFile.name, size: input.uploadedFile.size }
      : null,
    studioProductId: input.studioProductId,
    scheduledAt: input.scheduledAt,
  });
}

export default function StudioPostTab({ tenantId }: { tenantId: number }) {
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [products, setProducts] = useState<StudioProduct[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(
    null,
  );
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<
    number | null
  >(null);
  // Multi-select (2026-08-19): a post can target several channels at
  // once (e.g. a Facebook Page AND an Instagram account) sharing one
  // caption/media -- see publishing/post/route.ts's fan-out.
  const [selectedAccountIds, setSelectedAccountIds] = useState<number[]>([]);
  const [caption, setCaption] = useState("");
  const [isSuggestingCaption, setIsSuggestingCaption] = useState(false);
  const [postResult, setPostResult] = useState<PostResult>({
    status: "idle",
  });
  const [retryingJobId, setRetryingJobId] = useState<number | null>(null);
  const [scheduledAt, setScheduledAt] = useState("");
  const [scheduleResult, setScheduleResult] = useState<ScheduleResult>({
    status: "idle",
  });
  // Item #6 (2026-08-19): "Post"/"Schedule" open this confirmation instead
  // of acting immediately. Stays open through the full async action
  // (isConfirming={postResult.status === "posting"} etc. below) rather
  // than closing right away, so the confirm button's loading state is
  // real -- same pattern as StudioCreateWizard.tsx's generate confirm.
  const [pendingAction, setPendingAction] = useState<
    "post" | "schedule" | null
  >(null);
  // Round 4 (2026-08-25): the schedule confirm dialog's affirmative-
  // consent checkbox -- deliberately starts unchecked every time the
  // dialog opens (never pre-checked, never carried over from a previous
  // open) and gates the confirm button via ConfirmDialog's own
  // confirmDisabled prop. Irrelevant to the "post" (post-now) branch,
  // which has never needed consent (a human is directly, manually
  // posting in the moment -- there is nothing automated to consent to).
  const [scheduleConsentAccepted, setScheduleConsentAccepted] =
    useState(false);
  // Idempotency (2026-08-20 corrective audit): resolved via
  // resolveIdempotencyKey at dialog-open time -- reused across a
  // close/reopen with the identical payload (see that function's own
  // comment for the full lifecycle), NOT simply regenerated on every
  // open. React state here just mirrors whatever resolveIdempotencyKey
  // returned so the actual fetch can read it; sessionStorage (via
  // resolveIdempotencyKey) is the durable source that survives a refresh.
  const [postIdempotencyKey, setPostIdempotencyKey] = useState<string | null>(
    null,
  );
  const [scheduleIdempotencyKey, setScheduleIdempotencyKey] = useState<
    string | null
  >(null);
  // Local preview for a freshly-picked file, before it's ever uploaded
  // anywhere -- library assets already show a thumbnail in the picker
  // grid itself, so this only covers the "Or upload a new file" gap.
  // Derived via useMemo (not useState+effect) so creating the object URL
  // is plain render-time derivation, not a setState call inside an
  // effect -- the effect below exists ONLY to revoke the previous URL,
  // an actual side effect on an external system (the browser's blob URL
  // registry), which is what useEffect is for.
  const uploadedFilePreviewUrl = useMemo(
    () => (uploadedFile ? URL.createObjectURL(uploadedFile) : null),
    [uploadedFile],
  );

  useEffect(() => {
    return () => {
      if (uploadedFilePreviewUrl) {
        URL.revokeObjectURL(uploadedFilePreviewUrl);
      }
    };
  }, [uploadedFilePreviewUrl]);

  function toggleAccountSelected(accountId: number) {
    setSelectedAccountIds((current) =>
      current.includes(accountId)
        ? current.filter((id) => id !== accountId)
        : [...current, accountId],
    );
  }

  useEffect(() => {
    async function load() {
      const [assetsResponse, productsResponse, accountsResponse] =
        await Promise.all([
          fetch(`/api/app/studio/assets?tenantId=${tenantId}&type=image`, {
            cache: "no-store",
          }),
          fetch(`/api/app/studio/products?tenantId=${tenantId}`, {
            cache: "no-store",
          }),
          fetch(`/api/app/publishing/accounts?tenantId=${tenantId}`, {
            cache: "no-store",
          }),
        ]);

      if (assetsResponse.ok) {
        const body = (await assetsResponse.json()) as {
          assets: StudioAsset[];
        };
        setAssets(body.assets);
      }

      if (productsResponse.ok) {
        const body = (await productsResponse.json()) as {
          products: StudioProduct[];
        };
        setProducts(body.products);
      }

      if (accountsResponse.ok) {
        const body = (await accountsResponse.json()) as {
          accounts: SocialAccount[];
        };
        setAccounts(body.accounts);

        // Pre-select the first account only, matching the old
        // single-select's default -- everything else stays an explicit
        // opt-in via checkbox.
        if (body.accounts.length > 0) {
          setSelectedAccountIds([body.accounts[0].id]);
        }
      }
    }

    void load();
  }, [tenantId]);

  const selectedAsset =
    assets.find((asset) => asset.id === selectedAssetId) ?? null;

  const selectedProduct =
    products.find((product) => product.id === selectedProductId) ?? null;

  // TikTok Content Posting is video.upload scope only in this phase --
  // used by openPostConfirm/handlePost below to reject a TikTok channel
  // + image combination before ever hitting the server-side check
  // publishing/post/route.ts also does (that one's the real guard; this
  // is just a faster/friendlier error for the common case).
  function selectedMediaIsImage(): boolean {
    if (selectedAsset) {
      return selectedAsset.type === "image";
    }

    return uploadedFile ? !uploadedFile.type.startsWith("video/") : false;
  }

  // Recomputed on every render (cheap, no useMemo needed) -- re-evaluates
  // against the current wall-clock time each time scheduledAt or anything
  // else changes, so a value that was valid when typed but has since
  // slipped into the past/too-soon window is caught before Schedule is
  // clicked, not only at that click.
  const scheduledAtValidationMessage = scheduledAt
    ? validateScheduledAt(scheduledAt, new Date())
    : null;

  async function handleSuggestCaption() {
    // Product context (ชื่อ/คำอธิบายสินค้าที่เลือกไว้) takes priority when
    // picked -- falls back to the asset's own generation prompt, then the
    // uploaded filename, same as before. The filename fallback is now just
    // a label for the request, not the AI's only source of truth about
    // what's in the picture -- see the image payload below, which is what
    // actually fixes a bare filename ("มั่วแคปชั่น" for an unrelated
    // upload) producing a caption unrelated to the real image.
    const brief = selectedProduct
      ? [selectedProduct.name, selectedProduct.description]
          .filter(Boolean)
          .join(" - ")
      : (selectedAsset?.promptUsed ??
        (uploadedFile ? uploadedFile.name : ""));

    if (!brief) {
      return;
    }

    setIsSuggestingCaption(true);

    try {
      // Vision payload: an already-stored asset just needs its id (the
      // route reads the file itself, see caption/route.ts's
      // loadTenantAssetImage); a freshly-picked file only exists in the
      // browser so far, so it's resized+base64-encoded here first. Video
      // never gets an image attached -- there's no single frame to
      // sensibly caption from, same text-only path as before.
      let imagePayload: { imageBase64: string; mimeType: string } | null =
        null;
      let studioAssetId: number | null = null;

      if (selectedAsset && selectedAsset.type === "image") {
        studioAssetId = selectedAsset.id;
      } else if (uploadedFile && selectedMediaIsImage()) {
        imagePayload = await resizeImageFileToBase64(uploadedFile);
      }

      const response = await fetch("/api/app/studio/caption", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          brief,
          studioAssetId,
          ...imagePayload,
        }),
      });

      const body = (await response.json()) as {
        caption?: string;
        message?: string;
        error?: string;
      };

      if (response.ok && body.caption) {
        setCaption(body.caption);
      }
    } finally {
      setIsSuggestingCaption(false);
    }
  }

  // Item #6 (2026-08-19): validated up front so the confirm dialog never
  // opens for an action that can't actually run -- handlePost() below
  // still repeats these same two checks as its own first line of
  // defense (harmless redundancy, not the single source of truth for
  // validation either way).
  function openPostConfirm() {
    if (selectedAccountIds.length === 0) {
      setPostResult({
        status: "error",
        message: "Please select at least one channel to post to",
      });
      return;
    }

    if (!selectedAsset && !uploadedFile) {
      setPostResult({
        status: "error",
        message: "Please select an asset from the library or upload a new file",
      });
      return;
    }

    if (
      selectedMediaIsImage() &&
      selectedAccountIds.some(
        (id) => accounts.find((a) => a.id === id)?.platform === "tiktok",
      )
    ) {
      setPostResult({
        status: "error",
        message: "TikTok only supports video posts, not images",
      });
      return;
    }

    setPostResult({ status: "idle" });
    setPostIdempotencyKey(
      resolveIdempotencyKey(
        tenantId,
        "post",
        buildPostPayloadSignature({
          selectedAccountIds,
          caption,
          studioAssetId: selectedAsset?.id ?? null,
          uploadedFile,
        }),
      ),
    );
    setPendingAction("post");
  }

  async function handleConfirmPost() {
    await handlePost();
    setPendingAction(null);
  }

  async function handlePost() {
    if (selectedAccountIds.length === 0) {
      setPostResult({
        status: "error",
        message: "Please select at least one channel to post to",
      });
      return;
    }

    if (!selectedAsset && !uploadedFile) {
      setPostResult({
        status: "error",
        message: "Please select an asset from the library or upload a new file",
      });
      return;
    }

    if (
      selectedMediaIsImage() &&
      selectedAccountIds.some(
        (id) => accounts.find((a) => a.id === id)?.platform === "tiktok",
      )
    ) {
      setPostResult({
        status: "error",
        message: "TikTok only supports video posts, not images",
      });
      return;
    }

    setPostResult({ status: "posting" });

    try {
      const file = selectedAsset
        ? await fileFromMediaUrl(
            selectedAsset.fileUrl,
            `studio-asset-${selectedAsset.id}.png`,
          )
        : uploadedFile!;

      const formData = new FormData();
      for (const accountId of selectedAccountIds) {
        formData.append("socialAccountIds", String(accountId));
      }
      formData.append("file", file);
      formData.append("caption", caption);

      if (selectedAsset) {
        formData.append("studioAssetId", String(selectedAsset.id));
      }

      // Falls back to a fresh key only if this somehow ran without going
      // through openPostConfirm first (defensive -- the button that calls
      // handleConfirmPost is only reachable via that path today).
      const idempotencyKeyToSend = postIdempotencyKey ?? crypto.randomUUID();
      formData.append("idempotencyKey", idempotencyKeyToSend);

      let response: Response;

      try {
        response = await fetch("/api/app/publishing/post", {
          method: "POST",
          body: formData,
        });
      } catch {
        // Ambiguous (2026-08-20 corrective audit): fetch() itself threw,
        // meaning no HTTP response was ever received -- the server may
        // have processed and even posted successfully before the network
        // failed on the way back. Deliberately do NOT clear the pending
        // operation here: it stays in sessionStorage under
        // idempotencyKeyToSend, so reopening this dialog with the same
        // payload reuses the same key instead of risking a real duplicate
        // post under a fresh one.
        setPostResult({
          status: "error",
          message:
            "ไม่ได้รับการตอบกลับจากเซิร์ฟเวอร์ (เครือข่ายขัดข้องหรือหมดเวลา) ระบบยังไม่ยืนยันผลลัพธ์ -- เปิดยืนยันใหม่ด้วยเนื้อหาเดิมได้โดยไม่โพสต์ซ้ำ",
        });
        return;
      }

      if (RETRIABLE_HTTP_STATUS_CODES.has(response.status)) {
        // Ambiguous (2026-08-21 corrective audit): a response WAS
        // received, but this status means the server itself couldn't
        // give a definitive answer -- a 5xx may have happened AFTER the
        // database work already committed (see preparePostGroupAndJobs's
        // transaction boundary), a 429 could be pre- or mid-processing,
        // a 408 means the server gave up waiting. The pending operation
        // stays, same as the network-throw case above.
        setPostResult({
          status: "error",
          message: `เซิร์ฟเวอร์ไม่พร้อมชั่วคราว (รหัส ${response.status}) ระบบยังไม่ยืนยันผลลัพธ์ -- เปิดยืนยันใหม่ด้วยเนื้อหาเดิมได้โดยไม่โพสต์ซ้ำ`,
        });
        return;
      }

      let body: { jobs?: JobResult[]; error?: string };

      try {
        body = (await response.json()) as { jobs?: JobResult[]; error?: string };
      } catch {
        // Ambiguous: got a response with a status we'd otherwise treat as
        // definitive, but couldn't read what it actually said -- can't
        // confirm the operation was (or wasn't) carried out, so this
        // stays unresolved rather than being guessed at either way.
        setPostResult({
          status: "error",
          message:
            "ไม่สามารถอ่านผลลัพธ์จากเซิร์ฟเวอร์ได้ ระบบยังไม่ยืนยันผลลัพธ์ -- เปิดยืนยันใหม่ด้วยเนื้อหาเดิมได้โดยไม่โพสต์ซ้ำ",
        });
        return;
      }

      // Everything below this point had both a real HTTP response AND a
      // successfully parsed body, and the status wasn't in the retriable
      // set above -- a definitive answer, whatever it says. Clearing lets
      // the NEXT open mint a fresh key (matters for the 409/validation-
      // failure case, and for a deliberate future repost of the same
      // asset after success).
      clearPendingOperation(tenantId, "post");

      if (response.ok && body.jobs) {
        setPostResult({ status: "done", jobs: body.jobs });
      } else if (response.status === 409) {
        // Same idempotencyKey, different content -- see
        // publishing/post/route.ts's own comment. Distinct from a normal
        // failure only in that the message explains WHY (never silently
        // retried, never silently reused a stale result).
        setPostResult({
          status: "error",
          message:
            body.error ??
            "This action was already submitted with different content. Please refresh and try again.",
        });
      } else {
        setPostResult({
          status: "error",
          message: body.error ?? "Failed to post",
        });
      }
    } catch {
      setPostResult({
        status: "error",
        message: "An error occurred while posting",
      });
    }
  }

  // Per-channel "retry" for a single failed job from the last post
  // result -- never re-touches its sibling jobs under the same
  // post_group_id (see publishing/jobs/[id]/retry/route.ts's own
  // comment). Replaces just that one entry in postResult.jobs in place so
  // already-succeeded channels keep showing their success.
  async function handleRetryJob(jobId: number) {
    setRetryingJobId(jobId);

    try {
      const response = await fetch(
        `/api/app/publishing/jobs/${jobId}/retry`,
        { method: "POST" },
      );

      const body = (await response.json()) as {
        status?: "posted" | "processing";
        externalPostId?: string;
        providerJobId?: string;
        error?: string;
      };

      setPostResult((current) => {
        if (current.status !== "done") {
          return current;
        }

        return {
          status: "done",
          jobs: current.jobs.map((job) =>
            job.jobId === jobId
              ? response.ok && body.status === "posted"
                ? {
                    ...job,
                    status: "posted",
                    externalPostId: body.externalPostId,
                    error: undefined,
                  }
                : response.ok && body.status === "processing"
                  ? // TikTok only (2026-09-03) -- retry re-uploaded
                    // successfully and is now waiting on TikTok's own
                    // processing, same as the initial post path.
                    { ...job, status: "processing", error: undefined }
                  : { ...job, status: "failed", error: body.error ?? "Retry failed" }
              : job,
          ),
        };
      });
    } catch {
      setPostResult((current) => {
        if (current.status !== "done") {
          return current;
        }

        return {
          status: "done",
          jobs: current.jobs.map((job) =>
            job.jobId === jobId
              ? { ...job, status: "failed", error: "An error occurred while retrying" }
              : job,
          ),
        };
      });
    } finally {
      setRetryingJobId(null);
    }
  }

  // Item #6 (2026-08-19): same "validate before opening the dialog"
  // split as openPostConfirm above.
  function openScheduleConfirm() {
    if (selectedAccountIds.length === 0) {
      setScheduleResult({
        status: "error",
        message: "Please select at least one channel to post to",
      });
      return;
    }

    // TikTok Content Posting isn't wired into the Agenda CMO auto-publish
    // worker in this phase (draft-to-inbox only, no scheduling -- see
    // createScheduledPost's own server-side guard in studio-schedule.ts,
    // which is the real enforcement; this is just a faster/friendlier
    // error for the common case).
    if (
      selectedAccountIds.some(
        (id) => accounts.find((a) => a.id === id)?.platform === "tiktok",
      )
    ) {
      setScheduleResult({
        status: "error",
        message: "TikTok doesn't support scheduling yet -- use Post now instead",
      });
      return;
    }

    if (!selectedAsset && !uploadedFile) {
      setScheduleResult({
        status: "error",
        message: "Please select an asset from the library or upload a new file",
      });
      return;
    }

    if (!scheduledAt) {
      setScheduleResult({
        status: "error",
        message: "Please specify the date and time to schedule",
      });
      return;
    }

    const scheduleValidationError = validateScheduledAt(
      scheduledAt,
      new Date(),
    );

    if (scheduleValidationError) {
      setScheduleResult({ status: "error", message: scheduleValidationError });
      return;
    }

    setScheduleResult({ status: "idle" });
    setScheduleIdempotencyKey(
      resolveIdempotencyKey(
        tenantId,
        "schedule",
        buildSchedulePayloadSignature({
          selectedAccountIds,
          caption,
          studioAssetId: selectedAsset?.id ?? null,
          uploadedFile,
          studioProductId: selectedProductId,
          scheduledAt,
        }),
      ),
    );
    setScheduleConsentAccepted(false);
    setPendingAction("schedule");
  }

  async function handleConfirmSchedule() {
    await handleSchedule();
    setPendingAction(null);
  }

  // Round 6 P1-2 correction: "ตั้งเวลา" saves a pending bookmark only (see
  // studio-schedule.ts's comment) -- requires a library asset with a real
  // fileUrl already saved somewhere, not an ad-hoc uploadedFile that only
  // exists as an in-memory File object until "โพสต์" actually uploads it.
  async function handleSchedule() {
    if (selectedAccountIds.length === 0) {
      setScheduleResult({
        status: "error",
        message: "Please select at least one channel to post to",
      });
      return;
    }

    if (
      selectedAccountIds.some(
        (id) => accounts.find((a) => a.id === id)?.platform === "tiktok",
      )
    ) {
      setScheduleResult({
        status: "error",
        message: "TikTok doesn't support scheduling yet -- use Post now instead",
      });
      return;
    }

    if (!selectedAsset && !uploadedFile) {
      setScheduleResult({
        status: "error",
        message: "Please select an asset from the library or upload a new file",
      });
      return;
    }

    if (!scheduledAt) {
      setScheduleResult({
        status: "error",
        message: "Please specify the date and time to schedule",
      });
      return;
    }

    const scheduleValidationError = validateScheduledAt(
      scheduledAt,
      new Date(),
    );

    if (scheduleValidationError) {
      setScheduleResult({ status: "error", message: scheduleValidationError });
      return;
    }

    setScheduleResult({ status: "scheduling" });

    try {
      // studio_scheduled_posts requires a real studio_assets row to point
      // to (studioAssetId is a NOT NULL FK) -- a freshly-picked
      // uploadedFile only exists as an in-memory File in the browser, so
      // it has to be promoted into a real library asset first. This is
      // the fix for the "Schedule doesn't work right after uploading"
      // bug: previously this case was just rejected outright.
      let studioAssetId = selectedAsset?.id;

      if (!studioAssetId && uploadedFile) {
        const uploadFormData = new FormData();
        uploadFormData.append("tenantId", String(tenantId));
        uploadFormData.append("file", uploadedFile);

        const uploadResponse = await fetch("/api/app/studio/assets", {
          method: "POST",
          body: uploadFormData,
        });

        const uploadBody = (await uploadResponse.json()) as {
          asset?: StudioAsset;
          error?: string;
        };

        if (!uploadResponse.ok || !uploadBody.asset) {
          throw new Error(uploadBody.error || "Failed to save the uploaded file");
        }

        studioAssetId = uploadBody.asset.id;
        // Reflecting this in component state (setSelectedAssetId /
        // setUploadedFile) is deliberately DEFERRED until after the
        // scheduled-posts call below also succeeds -- see that fetch's
        // own comment on why: doing it here would silently change what
        // buildSchedulePayloadSignature computes on a reopen after an
        // ambiguous failure of the NEXT call, breaking key reuse for the
        // one case (a fresh upload) that actually needs it most.
        setAssets((current) => [uploadBody.asset!, ...current]);
      }

      const idempotencyKeyToSend =
        scheduleIdempotencyKey ?? crypto.randomUUID();

      let response: Response;

      try {
        response = await fetch("/api/app/studio/scheduled-posts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId,
            socialAccountIds: selectedAccountIds,
            studioAssetId,
            studioProductId: selectedProductId,
            caption: caption || null,
            scheduledAt: new Date(scheduledAt).toISOString(),
            idempotencyKey: idempotencyKeyToSend,
            // Round 4 (2026-08-25): the affirmative checkbox in this
            // dialog already gates whether this call can even fire (the
            // confirm button stays disabled via ConfirmDialog's
            // confirmDisabled until scheduleConsentAccepted is true) --
            // this field just carries that same fact to the server,
            // which independently re-validates it (never trusts it
            // alone) and is the one that actually stamps the real
            // timestamp/actor/version.
            consentAccepted: scheduleConsentAccepted,
            // Round 4 corrective audit (2026-08-26): the browser's own
            // IANA timezone at the moment of confirming -- becomes one of
            // the server-computed consent fingerprint's own input fields
            // (see grantAutoPublishConsent). Read fresh here, not cached,
            // so it always reflects what the confirm dialog actually
            // displayed via formatTimezoneLabel just above.
            consentTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        });
      } catch {
        // Ambiguous (2026-08-20 corrective audit): no HTTP response was
        // ever received. The pending operation stays in sessionStorage
        // (not cleared) so reopening this dialog with the same payload
        // reuses idempotencyKeyToSend instead of risking a duplicate
        // schedule row under a fresh key. Component state (selectedAsset/
        // uploadedFile) is also untouched above for the same reason --
        // the reopen recomputes the identical signature.
        setScheduleResult({
          status: "error",
          message:
            "ไม่ได้รับการตอบกลับจากเซิร์ฟเวอร์ (เครือข่ายขัดข้องหรือหมดเวลา) ระบบยังไม่ยืนยันผลลัพธ์ -- เปิดยืนยันใหม่ด้วยเนื้อหาเดิมได้โดยไม่สร้างรายการซ้ำ",
        });
        return;
      }

      if (RETRIABLE_HTTP_STATUS_CODES.has(response.status)) {
        // Ambiguous (2026-08-21 corrective audit) -- same reasoning as
        // handlePost's own retriable-status branch: a 5xx/408/429/425
        // response doesn't confirm whether the schedule row was created,
        // so the pending operation (and component state above) stay
        // untouched for a safe reopen-and-retry.
        setScheduleResult({
          status: "error",
          message: `เซิร์ฟเวอร์ไม่พร้อมชั่วคราว (รหัส ${response.status}) ระบบยังไม่ยืนยันผลลัพธ์ -- เปิดยืนยันใหม่ด้วยเนื้อหาเดิมได้โดยไม่สร้างรายการซ้ำ`,
        });
        return;
      }

      let body: { error?: string };

      try {
        body = (await response.json()) as { error?: string };
      } catch {
        setScheduleResult({
          status: "error",
          message:
            "ไม่สามารถอ่านผลลัพธ์จากเซิร์ฟเวอร์ได้ ระบบยังไม่ยืนยันผลลัพธ์ -- เปิดยืนยันใหม่ด้วยเนื้อหาเดิมได้โดยไม่สร้างรายการซ้ำ",
        });
        return;
      }

      // A real HTTP response with a parseable body, at a non-retriable
      // status, is definitive.
      clearPendingOperation(tenantId, "schedule");

      if (!response.ok) {
        throw new Error(
          response.status === 409
            ? (body.error ??
                "This action was already submitted with different content. Please refresh and try again.")
            : body.error || "Failed to schedule",
        );
      }

      // Only now that the schedule row is confirmed created do we adopt
      // the promoted asset as the selection -- see the comment above.
      if (uploadedFile) {
        setSelectedAssetId(studioAssetId!);
        setUploadedFile(null);
      }

      setScheduleResult({ status: "success" });
      setScheduledAt("");
    } catch (caughtError) {
      setScheduleResult({
        status: "error",
        message:
          caughtError instanceof Error
            ? caughtError.message
            : "An error occurred while scheduling",
      });
    }
  }

  return (
    <div className="rounded-[18px] border border-[#DFE5F3] bg-white shadow-[0_10px_30px_rgba(16,25,54,0.04)] p-4">
      <p className="mb-3 text-[13.5px] font-semibold text-[#101936]">
        Select an asset from the library
      </p>

      <div className="mb-4 grid grid-cols-4 gap-2 sm:grid-cols-6">
        {assets.map((asset) => (
          <button
            key={asset.id}
            type="button"
            onClick={() => {
              setSelectedAssetId(asset.id);
              setUploadedFile(null);
            }}
            className={[
              "relative overflow-hidden rounded-[10px] border-2",
              selectedAssetId === asset.id
                ? "border-[#146BFF]"
                : "border-transparent",
            ].join(" ")}
          >
            <img
              src={asset.fileUrl}
              alt=""
              className="aspect-square w-full object-cover"
            />

            {/* Badged, not hidden -- reusing an already-posted asset for
                another channel/campaign is a legitimate thing to want.
                Both can apply at once (scheduled once, posted
                separately), so both render independently. */}
            <span className="absolute bottom-1 left-1 flex gap-1">
              {asset.posted && (
                <span className="rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  โพสแล้ว
                </span>
              )}
              {asset.scheduled && (
                <span className="rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  ตั้งเวลาแล้ว
                </span>
              )}
            </span>
          </button>
        ))}
      </div>

      {assets.length > 0 && assets.every((asset) => asset.posted) && (
        <p className="-mt-2 mb-4 text-[11.5px] text-[#687292]">
          ทุกไฟล์ในคลังนี้เคยโพสไปแล้ว — เลือกซ้ำได้ตามปกติ หรืออัปโหลดไฟล์ใหม่ด้านล่าง
        </p>
      )}

      <p className="mb-2 text-[13.5px] font-semibold text-[#101936]">
        Or upload a new file
      </p>

      {/* Native <input type="file"> has no "placeholder" -- an empty one
          shows the browser's own localized default text ("No file chosen"
          in English Chrome), which reads as inert status text rather than a
          clickable control. Hiding the native input and driving it via a
          styled <label> (standard pattern for a custom file-picker look)
          shows "Choose file" instead, and the chosen filename once picked. */}
      <label
        htmlFor="studio-post-file-upload"
        className="mb-4 inline-flex w-fit cursor-pointer items-center gap-2 rounded-[10px] border border-[#DFE5F3] px-3 py-2 text-[12.5px] font-semibold text-[#146BFF] hover:bg-[#F3F6FF]"
      >
        {uploadedFile ? uploadedFile.name : "Choose file"}
      </label>

      <input
        id="studio-post-file-upload"
        type="file"
        accept="image/*,video/*"
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          setUploadedFile(file);
          if (file) {
            setSelectedAssetId(null);
          }
        }}
        className="sr-only"
      />

      {/* Item #2 (2026-08-20 audit pass): one unified, larger preview
          covering whichever selection method was used (library pick or
          fresh upload) -- confirms the right file was chosen before
          hitting Post/Schedule, with real metadata instead of a tiny
          unlabeled thumbnail. */}
      {selectedAsset && (
        <SelectedAssetPreview
          // Keyed by fileUrl so picking a DIFFERENT library asset remounts
          // a fresh instance -- see the component's own comment on why
          // that replaces a manual state-reset effect.
          key={selectedAsset.fileUrl}
          fileUrl={selectedAsset.fileUrl}
          fileName={selectedAsset.fileUrl.split("/").pop() ?? "asset"}
          mediaType={selectedAsset.type}
          fileSizeBytes={null}
          posted={selectedAsset.posted}
          scheduled={selectedAsset.scheduled}
          onRemove={() => setSelectedAssetId(null)}
        />
      )}

      {uploadedFile && uploadedFilePreviewUrl && (
        <SelectedAssetPreview
          key={uploadedFilePreviewUrl}
          fileUrl={uploadedFilePreviewUrl}
          fileName={uploadedFile.name}
          mediaType={uploadedFile.type.startsWith("video/") ? "video" : "image"}
          fileSizeBytes={uploadedFile.size}
          onRemove={() => setUploadedFile(null)}
        />
      )}

      <p className="mb-1.5 text-[13.5px] font-semibold text-[#101936]">
        Related product (optional)
      </p>

      <select
        value={selectedProductId ?? ""}
        onChange={(event) =>
          setSelectedProductId(Number(event.target.value) || null)
        }
        className="mb-4 w-full rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-2 text-[13px] text-[#101936]"
      >
        <option value="">-- None --</option>
        {products.map((product) => (
          <option key={product.id} value={product.id}>
            {product.name}
          </option>
        ))}
      </select>

      <p className="mb-1.5 text-[13.5px] font-semibold text-[#101936]">
        Select channels to post to
      </p>

      {/* Multi-select checkboxes (2026-08-19), replacing the old
          single-select <select> -- one caption/media, several channels
          at once. */}
      <div className="mb-4 flex flex-col gap-1.5">
        {accounts.map((account) => (
          <label
            key={account.id}
            className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-2 text-[13px] text-[#101936]"
          >
            <input
              type="checkbox"
              checked={selectedAccountIds.includes(account.id)}
              onChange={() => toggleAccountSelected(account.id)}
              className="h-4 w-4"
            />
            {account.platform === "instagram"
              ? `Instagram: @${account.pageName}`
              : account.platform === "tiktok"
                ? `TikTok: ${account.pageName}`
                : `Facebook: ${account.pageName}`}
          </label>
        ))}
      </div>

      {accounts.length === 0 && (
        <p className="mb-4 text-[12px] font-semibold text-[#C98500]">
          No Facebook Page connected yet. Go to the Publishing page
          to connect one first.
        </p>
      )}

      <div className="mb-1.5 flex items-center justify-between">
        <p className="text-[13.5px] font-semibold text-[#101936]">
          Caption
        </p>

        <button
          type="button"
          onClick={() => void handleSuggestCaption()}
          disabled={isSuggestingCaption}
          className="text-[12px] font-semibold text-[#146BFF] disabled:opacity-50"
        >
          {isSuggestingCaption
            ? "Thinking..."
            : "AI Caption Assist"}
        </button>
      </div>

      <textarea
        value={caption}
        onChange={(event) => setCaption(event.target.value)}
        rows={3}
        placeholder="Write your post caption..."
        className="mb-4 w-full rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-2 text-[13px] text-[#101936]"
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={openPostConfirm}
          disabled={postResult.status === "posting"}
          className="min-h-11 rounded-[14px] bg-[#146BFF] px-5 py-2.5 text-[13.5px] font-semibold text-white disabled:opacity-50"
        >
          {postResult.status === "posting" ? "Posting..." : "Post"}
        </button>

        {/* Round 6 P1-2 correction: pending-bookmark only (see
            handleSchedule's comment) -- shows up on the Agenda CMO page,
            nothing auto-publishes. min-h-11 (44px) matches the standard
            minimum accessible touch-target size -- the old py-2.5 sizing
            was too small to hit reliably, especially on mobile.
            Item #3 (2026-08-20 audit pass): explicit label (was
            previously unlabeled -- only distinguishable by position next
            to the Post/Schedule buttons), explicit timezone text next to
            it (Intl.DateTimeFormat, not a hardcoded "Asia/Bangkok" --
            correct if this admin panel is ever used from another
            timezone), a `min` that disables picking a past date/time, and
            inline validation text for "too soon" -- all client-side UX
            only; the backend is the actual source of truth (stores UTC,
            never trusts this field's validity on its own). */}
        <div className="flex flex-col gap-1">
          <label
            htmlFor="studio-post-scheduled-at"
            className="text-[11.5px] font-semibold text-[#687292]"
          >
            วันเวลาที่ต้องการตั้งเวลา ({formatTimezoneLabel(new Date())})
          </label>
          <input
            id="studio-post-scheduled-at"
            type="datetime-local"
            value={scheduledAt}
            min={toDatetimeLocalValue(new Date())}
            aria-describedby={
              scheduledAtValidationMessage
                ? "studio-post-scheduled-at-error"
                : undefined
            }
            aria-invalid={scheduledAtValidationMessage ? true : undefined}
            onChange={(event) => setScheduledAt(event.target.value)}
            className="min-h-11 min-w-[200px] rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-3 text-[14px] text-[#101936]"
          />
          {scheduledAtValidationMessage && (
            <p
              id="studio-post-scheduled-at-error"
              className="text-[11.5px] font-semibold text-[#D03B3B]"
            >
              {scheduledAtValidationMessage}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={openScheduleConfirm}
          disabled={scheduleResult.status === "scheduling"}
          className="min-h-11 rounded-[14px] border border-[#DFE5F3] px-5 py-2.5 text-[13.5px] font-semibold text-[#146BFF] disabled:opacity-50"
        >
          {scheduleResult.status === "scheduling"
            ? "Scheduling..."
            : "Schedule"}
        </button>
      </div>

      {/* Per-channel status (2026-08-19) -- one line per selected
          channel, not a single combined message, since a batch can be
          "partial success" (some channels posted, some failed). Failed
          channels get their own Retry button, independent of the
          others -- see publishing/jobs/[id]/retry/route.ts. */}
      {postResult.status === "done" && (
        <ul className="mt-3 space-y-1.5">
          {postResult.jobs.map((job) => (
            <li
              key={job.jobId ?? job.socialAccountId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#DFE5F3] px-3 py-2 text-[12.5px]"
            >
              <span className="font-semibold text-[#101936]">
                {job.platform === "instagram"
                  ? `Instagram: @${job.pageName}`
                  : job.platform === "facebook"
                    ? `Facebook: ${job.pageName}`
                    : job.platform === "tiktok"
                      ? `TikTok: ${job.pageName}`
                      : `Account #${job.socialAccountId}`}
              </span>

              {job.status === "posted" ? (
                <span className="font-semibold text-[#0CA30C]">
                  ✅ Posted{job.externalPostId ? ` (ID: ${job.externalPostId})` : ""}
                </span>
              ) : job.status === "processing" ? (
                // TikTok only (2026-09-03) -- distinct from "in_progress"
                // on purpose: this isn't ambiguous, we KNOW the upload
                // reached TikTok successfully (publish_id in hand), we're
                // just waiting on TikTok's own processing/moderation,
                // which resolves in the background (poll-tiktok-
                // processing-cron.sh) independent of this page being
                // open. No Retry button -- retrying would just re-upload
                // a video that's already sitting in the creator's TikTok
                // inbox.
                <span className="font-semibold text-[#146BFF]">
                  ⏳ อัปโหลดสำเร็จ — TikTok กำลังประมวลผล ตรวจสอบใน TikTok inbox ภายหลัง
                </span>
              ) : job.status === "in_progress" ? (
                // Only reachable via a replayed response -- no Retry
                // button here on purpose: this job isn't actually failed
                // (retrying it would just 409 against the retry
                // endpoint's own atomic claim, since it requires
                // status='failed'), it's either still being attempted for
                // the first time or already mid-retry from elsewhere.
                <span className="font-semibold text-[#C98500]">
                  ⏳ กำลังดำเนินการ
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <span className="font-semibold text-[#D03B3B]">
                    ❌ {job.error ?? "Failed"}
                  </span>
                  {job.jobId !== null && (
                    <button
                      type="button"
                      onClick={() => void handleRetryJob(job.jobId!)}
                      disabled={retryingJobId === job.jobId}
                      className="rounded-lg border border-[#DFE5F3] px-2.5 py-1 text-[11.5px] font-semibold text-[#146BFF] disabled:opacity-50"
                    >
                      {retryingJobId === job.jobId ? "Retrying..." : "Retry"}
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Item #6 (2026-08-19): real link, not just a mention -- shown
          whenever at least one channel succeeded (partial success still
          gets one, since something real did go out). */}
      {postResult.status === "done" &&
        postResult.jobs.some((job) => job.status === "posted") && (
          <Link
            href="/app/agenda-cmo"
            className="mt-2 inline-block text-[12px] font-semibold text-[#146BFF] hover:underline"
          >
            ดูใน Agenda CMO →
          </Link>
        )}

      {postResult.status === "error" && (
        <p className="mt-3 text-[12.5px] font-semibold text-[#D03B3B]">
          {postResult.message}
        </p>
      )}

      {scheduleResult.status === "success" && (
        <div className="mt-3">
          <p className="text-[12.5px] font-semibold text-[#0CA30C]">
            ตั้งเวลาสำเร็จแล้ว
          </p>
          <Link
            href="/app/agenda-cmo"
            className="mt-1 inline-block text-[12px] font-semibold text-[#146BFF] hover:underline"
          >
            ดูใน Agenda CMO →
          </Link>
        </div>
      )}

      {scheduleResult.status === "error" && (
        <p className="mt-3 text-[12.5px] font-semibold text-[#D03B3B]">
          {scheduleResult.message}
        </p>
      )}

      {/* Item #6 (2026-08-19): one shared confirm dialog for both actions
          -- content differs (immediate vs scheduled), shell/a11y behavior
          doesn't (see ConfirmDialog.tsx). Stays open through the full
          async action so the confirm button's loading state is real, and
          backdrop-click/Escape are no-ops while actually in flight (same
          pattern as StudioCreateWizard.tsx's generate confirm). */}
      {pendingAction && (() => {
        const selectedAccountsForDialog = accounts.filter((account) =>
          selectedAccountIds.includes(account.id),
        );
        const isSchedule = pendingAction === "schedule";

        return (
          <ConfirmDialog
            title={
              pendingAction === "post" ? "ยืนยันการโพสต์" : "ยืนยันการตั้งเวลาโพสต์อัตโนมัติ"
            }
            description={
              pendingAction === "post"
                ? "การดำเนินการนี้จะเผยแพร่โพสต์จริงไปยังช่องทางที่เลือกทันที ไม่สามารถยกเลิกได้หลังจากนี้"
                : // Round 4 (2026-08-25): replaces the old "ระบบยังไม่โพสต์ให้
                  // อัตโนมัติ" copy -- that was accurate before this round, and
                  // would now be a false disclosure the moment consent is
                  // wired to a real eligibility gate.
                  "ระบบจะโพสต์เนื้อหานี้โดยอัตโนมัติในวันและเวลาที่กำหนดไปยังช่องทางที่เลือกไว้ด้านล่าง"
            }
            confirmLabel={
              pendingAction === "post"
                ? postResult.status === "posting"
                  ? "Posting..."
                  : "ยืนยันโพสต์"
                : scheduleResult.status === "scheduling"
                  ? "กำลังตั้งเวลา..."
                  : "ยืนยันและเปิดโพสต์อัตโนมัติ"
            }
            confirmDisabled={isSchedule && !scheduleConsentAccepted}
            isConfirming={
              pendingAction === "post"
                ? postResult.status === "posting"
                : scheduleResult.status === "scheduling"
            }
            onConfirm={() =>
              void (pendingAction === "post"
                ? handleConfirmPost()
                : handleConfirmSchedule())
            }
            onCancel={() => {
              const isBusy =
                pendingAction === "post"
                  ? postResult.status === "posting"
                  : scheduleResult.status === "scheduling";

              if (!isBusy) {
                setPendingAction(null);
              }
            }}
          >
            {/* Dialog body scrolls internally on a short viewport instead of
                letting the whole page overflow -- ConfirmDialog's own panel
                has no max-height, so long content (many channels) needs its
                own scroll boundary here. */}
            <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-0.5">
              <div className="flex items-center gap-3 rounded-[12px] border border-[#DFE5F3] bg-[#F6F9FF] p-2.5">
                {(selectedAsset?.fileUrl ?? uploadedFilePreviewUrl) &&
                  (selectedAsset?.type === "video" ||
                  uploadedFile?.type.startsWith("video/") ? (
                    <video
                      src={selectedAsset?.fileUrl ?? uploadedFilePreviewUrl!}
                      muted
                      className="h-12 w-12 shrink-0 rounded-[8px] object-cover"
                    />
                  ) : (
                    <img
                      src={selectedAsset?.fileUrl ?? uploadedFilePreviewUrl!}
                      alt=""
                      className="h-12 w-12 shrink-0 rounded-[8px] object-cover"
                    />
                  ))}
                <div className="min-w-0 flex-1 text-[12px] text-[#101936]">
                  <div className="truncate font-semibold">
                    {selectedAsset
                      ? (selectedAsset.promptUsed ?? `Asset #${selectedAsset.id}`)
                      : (uploadedFile?.name ?? "ไฟล์ที่เลือก")}
                  </div>
                  {selectedProduct && (
                    <div className="truncate text-[#687292]">
                      สินค้า: {selectedProduct.name}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#687292]">
                  ช่องทางที่จะโพสต์ ({selectedAccountsForDialog.length})
                </p>
                <ul className="space-y-1">
                  {selectedAccountsForDialog.map((account) => (
                    <li
                      key={account.id}
                      className="flex items-center justify-between gap-2 text-[12.5px] text-[#101936]"
                    >
                      <span>
                        {account.platform === "instagram"
                          ? `Instagram: @${account.pageName}`
                          : account.platform === "tiktok"
                            ? `TikTok: ${account.pageName}`
                            : `Facebook: ${account.pageName}`}
                      </span>
                      {/* Status is never conveyed by color alone -- the text
                          itself says "ใกล้หมดอายุ" / "เชื่อมต่ออยู่". */}
                      {account.status === "expiring_soon" ? (
                        <span className="shrink-0 rounded-full bg-[#FFF3D6] px-2 py-0.5 text-[10.5px] font-semibold text-[#8A6116]">
                          ใกล้หมดอายุ กรุณาเชื่อมต่อใหม่เร็วๆ นี้
                        </span>
                      ) : (
                        <span className="shrink-0 rounded-full bg-[#E7F6EC] px-2 py-0.5 text-[10.5px] font-semibold text-[#1F7A3F]">
                          เชื่อมต่ออยู่
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#687292]">
                  Caption
                </p>
                <p className="whitespace-pre-wrap text-[12.5px] text-[#101936]">
                  {caption.trim() || "(ไม่มี Caption)"}
                </p>
              </div>

              <div>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#687292]">
                  โหมด
                </p>
                <p className="text-[12.5px] font-semibold text-[#101936]">
                  {pendingAction === "post"
                    ? "โพสต์ทันที"
                    : scheduledAt
                      ? `ตั้งเวลา: ${new Date(scheduledAt).toLocaleString("th-TH", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })} (${formatTimezoneLabel(new Date(scheduledAt))})`
                      : "ตั้งเวลา"}
                </p>
              </div>

              {isSchedule && (
                <>
                  <p className="rounded-[10px] bg-[#F6F9FF] p-2.5 text-[11.5px] leading-relaxed text-[#687292]">
                    ท่านสามารถยกเลิกหรือเปลี่ยนเวลาได้ทุกเมื่อก่อนถึงกำหนดเวลาโพสต์ จากหน้า Agenda CMO
                  </p>

                  {/* Affirmative consent -- unchecked by default every time
                      this dialog opens (see scheduleConsentAccepted's own
                      state comment), min-h-11 touch target, label wraps the
                      whole clickable row for a larger tap area on mobile. */}
                  <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-[10px] border border-[#DFE5F3] p-2.5">
                    <input
                      type="checkbox"
                      checked={scheduleConsentAccepted}
                      onChange={(event) =>
                        setScheduleConsentAccepted(event.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 shrink-0"
                    />
                    <span className="text-[12.5px] leading-relaxed text-[#101936]">
                      ข้าพเจ้ารับทราบและยินยอมให้ระบบโพสต์เนื้อหานี้โดยอัตโนมัติไปยังช่องทางที่เลือกไว้ ตามวันและเวลาที่กำหนด
                    </span>
                  </label>
                </>
              )}
            </div>
          </ConfirmDialog>
        );
      })()}
    </div>
  );
}
