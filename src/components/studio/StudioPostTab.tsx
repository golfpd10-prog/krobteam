"use client";

import { useEffect, useState } from "react";

type StudioAsset = {
  id: number;
  type: "image" | "video";
  fileUrl: string;
  promptUsed: string | null;
};

type StudioProduct = {
  id: number;
  name: string;
  description: string | null;
};

type SocialAccount = {
  id: number;
  pageId: string;
  pageName: string;
};

type PostResult =
  | { status: "idle" }
  | { status: "posting" }
  | { status: "success"; facebookPostId: string }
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
  const [selectedAccountId, setSelectedAccountId] = useState<
    number | null
  >(null);
  const [caption, setCaption] = useState("");
  const [isSuggestingCaption, setIsSuggestingCaption] = useState(false);
  const [postResult, setPostResult] = useState<PostResult>({
    status: "idle",
  });
  const [scheduledAt, setScheduledAt] = useState("");
  const [scheduleResult, setScheduleResult] = useState<ScheduleResult>({
    status: "idle",
  });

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

        if (body.accounts.length > 0) {
          setSelectedAccountId(body.accounts[0].id);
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

  async function handlePost() {
    if (!selectedAccountId) {
      setPostResult({
        status: "error",
        message: "กรุณาเลือก Facebook Page ที่จะโพสต์",
      });
      return;
    }

    if (!selectedAsset && !uploadedFile) {
      setPostResult({
        status: "error",
        message: "กรุณาเลือกผลงานจากคลัง หรืออัปโหลดไฟล์ใหม่",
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
      formData.append("socialAccountId", String(selectedAccountId));
      formData.append("file", file);
      formData.append("caption", caption);

      const response = await fetch("/api/app/publishing/post", {
        method: "POST",
        body: formData,
      });

      const body = (await response.json()) as {
        ok?: boolean;
        facebookPostId?: string;
        error?: string;
      };

      if (response.ok && body.ok && body.facebookPostId) {
        setPostResult({
          status: "success",
          facebookPostId: body.facebookPostId,
        });
      } else {
        setPostResult({
          status: "error",
          message: body.error ?? "โพสต์ไม่สำเร็จ",
        });
      }
    } catch {
      setPostResult({
        status: "error",
        message: "เกิดข้อผิดพลาดระหว่างโพสต์",
      });
    }
  }

  // Round 6 P1-2 correction: "ตั้งเวลา" saves a pending bookmark only (see
  // studio-schedule.ts's comment) -- requires a library asset with a real
  // fileUrl already saved somewhere, not an ad-hoc uploadedFile that only
  // exists as an in-memory File object until "โพสต์" actually uploads it.
  async function handleSchedule() {
    if (!selectedAccountId) {
      setScheduleResult({
        status: "error",
        message: "กรุณาเลือก Facebook Page ที่จะโพสต์",
      });
      return;
    }

    if (!selectedAsset) {
      setScheduleResult({
        status: "error",
        message: "ตั้งเวลาได้เฉพาะผลงานจากคลังเท่านั้น (ไม่ใช่ไฟล์ที่เพิ่งอัปโหลด)",
      });
      return;
    }

    if (!scheduledAt) {
      setScheduleResult({
        status: "error",
        message: "กรุณาระบุวันและเวลาที่ต้องการตั้งเวลา",
      });
      return;
    }

    setScheduleResult({ status: "scheduling" });

    try {
      const response = await fetch("/api/app/studio/scheduled-posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          socialAccountId: selectedAccountId,
          studioAssetId: selectedAsset.id,
          studioProductId: selectedProductId,
          caption: caption || null,
          scheduledAt: new Date(scheduledAt).toISOString(),
        }),
      });

      const body = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(body.error || "ตั้งเวลาไม่สำเร็จ");
      }

      setScheduleResult({ status: "success" });
      setScheduledAt("");
    } catch (caughtError) {
      setScheduleResult({
        status: "error",
        message:
          caughtError instanceof Error
            ? caughtError.message
            : "เกิดข้อผิดพลาดระหว่างตั้งเวลา",
      });
    }
  }

  return (
    <div className="rounded-[18px] border border-[#DFE5F3] bg-white shadow-[0_10px_30px_rgba(16,25,54,0.04)] p-4">
      <p className="mb-3 text-[13.5px] font-semibold text-[#101936]">
        เลือกผลงานจากคลัง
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
              "overflow-hidden rounded-[10px] border-2",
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
          </button>
        ))}
      </div>

      <p className="mb-2 text-[13.5px] font-semibold text-[#101936]">
        หรืออัปโหลดไฟล์ใหม่
      </p>

      {/* Native <input type="file"> has no "placeholder" -- an empty one
          shows the browser's own localized default text ("ไม่ได้เลือกไฟล์ใด"
          in Thai Chrome), which reads as inert status text rather than a
          clickable control. Hiding the native input and driving it via a
          styled <label> (standard pattern for a custom file-picker look)
          shows "เลือกไฟล์" instead, and the chosen filename once picked. */}
      <label
        htmlFor="studio-post-file-upload"
        className="mb-4 inline-flex w-fit cursor-pointer items-center gap-2 rounded-[10px] border border-[#DFE5F3] px-3 py-2 text-[12.5px] font-semibold text-[#146BFF] hover:bg-[#F3F6FF]"
      >
        {uploadedFile ? uploadedFile.name : "เลือกไฟล์"}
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

      <p className="mb-1.5 text-[13.5px] font-semibold text-[#101936]">
        สินค้าที่เกี่ยวข้อง (ถ้ามี)
      </p>

      <select
        value={selectedProductId ?? ""}
        onChange={(event) =>
          setSelectedProductId(Number(event.target.value) || null)
        }
        className="mb-4 w-full rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-2 text-[13px] text-[#101936]"
      >
        <option value="">-- ไม่ระบุ --</option>
        {products.map((product) => (
          <option key={product.id} value={product.id}>
            {product.name}
          </option>
        ))}
      </select>

      <p className="mb-1.5 text-[13.5px] font-semibold text-[#101936]">
        เลือก Facebook Page
      </p>

      <select
        value={selectedAccountId ?? ""}
        onChange={(event) =>
          setSelectedAccountId(Number(event.target.value) || null)
        }
        className="mb-4 w-full rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-2 text-[13px] text-[#101936]"
      >
        <option value="">-- เลือก Page --</option>
        {accounts.map((account) => (
          <option key={account.id} value={account.id}>
            {account.pageName}
          </option>
        ))}
      </select>

      {accounts.length === 0 && (
        <p className="mb-4 text-[12px] font-semibold text-[#C98500]">
          ยังไม่ได้เชื่อมต่อ Facebook Page ไปที่หน้า Publishing
          เพื่อเชื่อมต่อก่อนนะคะ
        </p>
      )}

      <div className="mb-1.5 flex items-center justify-between">
        <p className="text-[13.5px] font-semibold text-[#101936]">
          แคปชั่น
        </p>

        <button
          type="button"
          onClick={() => void handleSuggestCaption()}
          disabled={isSuggestingCaption}
          className="text-[12px] font-semibold text-[#146BFF] disabled:opacity-50"
        >
          {isSuggestingCaption
            ? "กำลังคิด..."
            : "AI ช่วยคิดแคปชั่น"}
        </button>
      </div>

      <textarea
        value={caption}
        onChange={(event) => setCaption(event.target.value)}
        rows={3}
        placeholder="เขียนแคปชั่นโพสต์..."
        className="mb-4 w-full rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-2 text-[13px] text-[#101936]"
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handlePost()}
          disabled={postResult.status === "posting"}
          className="rounded-[14px] bg-[#146BFF] px-5 py-2.5 text-[13.5px] font-semibold text-white disabled:opacity-50"
        >
          {postResult.status === "posting" ? "กำลังโพสต์..." : "โพสต์"}
        </button>

        {/* Round 6 P1-2 correction: pending-bookmark only (see
            handleSchedule's comment) -- shows up on the Agenda CMO page,
            nothing auto-publishes. */}
        <input
          type="datetime-local"
          value={scheduledAt}
          onChange={(event) => setScheduledAt(event.target.value)}
          className="rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3 py-2.5 text-[13px] text-[#101936]"
        />

        <button
          type="button"
          onClick={() => void handleSchedule()}
          disabled={scheduleResult.status === "scheduling"}
          className="rounded-[14px] border border-[#DFE5F3] px-5 py-2.5 text-[13.5px] font-semibold text-[#146BFF] disabled:opacity-50"
        >
          {scheduleResult.status === "scheduling"
            ? "กำลังตั้งเวลา..."
            : "ตั้งเวลา"}
        </button>
      </div>

      {postResult.status === "success" && (
        <p className="mt-3 text-[12.5px] font-semibold text-[#0CA30C]">
          โพสต์สำเร็จค่ะ (Facebook Post ID: {postResult.facebookPostId})
        </p>
      )}

      {postResult.status === "error" && (
        <p className="mt-3 text-[12.5px] font-semibold text-[#D03B3B]">
          {postResult.message}
        </p>
      )}

      {scheduleResult.status === "success" && (
        <p className="mt-3 text-[12.5px] font-semibold text-[#0CA30C]">
          ตั้งเวลาแล้วค่ะ ดูรายการที่ตั้งไว้ได้ที่หน้า Agenda CMO
        </p>
      )}

      {scheduleResult.status === "error" && (
        <p className="mt-3 text-[12.5px] font-semibold text-[#D03B3B]">
          {scheduleResult.message}
        </p>
      )}
    </div>
  );
}
