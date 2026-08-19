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
  platform: "facebook" | "instagram";
  pageId: string;
  pageName: string;
};

type JobResult = {
  socialAccountId: number;
  jobId: number | null;
  platform: "facebook" | "instagram" | null;
  pageName: string | null;
  status: "posted" | "failed";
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
  // Idempotency (2026-08-20 audit pass): generated once per confirm-
  // dialog open, held in state (not recreated on every render), and sent
  // with the resulting network request. Covers a double-click on Confirm
  // (the button disables itself while sending, but the key is what the
  // BACKEND actually relies on, never the disabled state alone) and a
  // client-side timeout/retry of that same fetch. handleConfirmPost/
  // handleConfirmSchedule always close the dialog after one attempt
  // (success or error, see below) -- a manual re-click of "Post"/
  // "Schedule" to try again opens a fresh dialog and gets a fresh key,
  // which is correct: that's a new user-initiated action, not a retry of
  // the same network request.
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

  async function handleSuggestCaption() {
    // Product context (ชื่อ/คำอธิบายสินค้าที่เลือกไว้) takes priority when
    // picked -- falls back to the asset's own generation prompt, then the
    // uploaded filename, same as before.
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
      const response = await fetch("/api/app/studio/caption", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, brief }),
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

    setPostResult({ status: "idle" });
    setPostIdempotencyKey(crypto.randomUUID());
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
      formData.append(
        "idempotencyKey",
        postIdempotencyKey ?? crypto.randomUUID(),
      );

      const response = await fetch("/api/app/publishing/post", {
        method: "POST",
        body: formData,
      });

      const body = (await response.json()) as {
        jobs?: JobResult[];
        error?: string;
      };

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
        status?: "posted";
        externalPostId?: string;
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

    setScheduleResult({ status: "idle" });
    setScheduleIdempotencyKey(crypto.randomUUID());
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
        // The newly-created asset is now real library content -- reflect
        // that in state so it shows up selected/highlighted rather than
        // silently vanishing from the "Or upload a new file" slot.
        setAssets((current) => [uploadBody.asset!, ...current]);
        setSelectedAssetId(uploadBody.asset.id);
        setUploadedFile(null);
      }

      const response = await fetch("/api/app/studio/scheduled-posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          socialAccountIds: selectedAccountIds,
          studioAssetId,
          studioProductId: selectedProductId,
          caption: caption || null,
          scheduledAt: new Date(scheduledAt).toISOString(),
          idempotencyKey: scheduleIdempotencyKey ?? crypto.randomUUID(),
        }),
      });

      const body = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(
          response.status === 409
            ? (body.error ??
                "This action was already submitted with different content. Please refresh and try again.")
            : body.error || "Failed to schedule",
        );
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

      {/* Preview of the just-picked file, before it's ever uploaded --
          confirms the right file was chosen before hitting Post/Schedule. */}
      {uploadedFile && uploadedFilePreviewUrl && (
        <div className="mb-4 w-32 overflow-hidden rounded-[10px] border border-[#DFE5F3]">
          {uploadedFile.type.startsWith("video/") ? (
            <video
              src={uploadedFilePreviewUrl}
              controls
              className="aspect-square w-full object-cover"
            />
          ) : (
            <img
              src={uploadedFilePreviewUrl}
              alt="Preview of the selected file"
              className="aspect-square w-full object-cover"
            />
          )}
        </div>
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
            was too small to hit reliably, especially on mobile. */}
        <input
          type="datetime-local"
          value={scheduledAt}
          onChange={(event) => setScheduledAt(event.target.value)}
          className="min-h-11 min-w-[200px] rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-3 text-[14px] text-[#101936]"
        />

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
                    : `Account #${job.socialAccountId}`}
              </span>

              {job.status === "posted" ? (
                <span className="font-semibold text-[#0CA30C]">
                  ✅ Posted{job.externalPostId ? ` (ID: ${job.externalPostId})` : ""}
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
      {pendingAction && (
        <ConfirmDialog
          title={
            pendingAction === "post" ? "ยืนยันการโพสต์" : "ยืนยันการตั้งเวลาโพสต์"
          }
          description={
            pendingAction === "post"
              ? "การดำเนินการนี้จะเผยแพร่โพสต์จริงไปยังช่องทางที่เลือกทันที ไม่สามารถยกเลิกได้หลังจากนี้"
              : "จะถูกบันทึกเป็นรายการที่ตั้งเวลาไว้ในหน้า Agenda CMO เท่านั้น -- ระบบยังไม่โพสต์ให้อัตโนมัติ คุณต้องกลับมากดโพสต์เองอีกครั้งเมื่อถึงเวลา"
          }
          confirmLabel={
            pendingAction === "post"
              ? postResult.status === "posting"
                ? "Posting..."
                : "ยืนยันโพสต์"
              : scheduleResult.status === "scheduling"
                ? "Scheduling..."
                : "ยืนยันตั้งเวลา"
          }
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
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-[12px] border border-[#DFE5F3] bg-[#F6F9FF] p-2.5">
              {(selectedAsset?.fileUrl ?? uploadedFilePreviewUrl) && (
                <img
                  src={selectedAsset?.fileUrl ?? uploadedFilePreviewUrl!}
                  alt=""
                  className="h-12 w-12 shrink-0 rounded-[8px] object-cover"
                />
              )}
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
                ช่องทางที่จะโพสต์
              </p>
              <ul className="space-y-1">
                {accounts
                  .filter((account) => selectedAccountIds.includes(account.id))
                  .map((account) => (
                    <li key={account.id} className="text-[12.5px] text-[#101936]">
                      {account.platform === "instagram"
                        ? `Instagram: @${account.pageName}`
                        : `Facebook: ${account.pageName}`}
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
                      })} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`
                    : "ตั้งเวลา"}
              </p>
            </div>
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}
