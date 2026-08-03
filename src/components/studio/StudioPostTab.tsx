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

  return (
    <div className="rounded-[24px] border border-[#E4DECC] bg-white p-4">
      <p className="mb-3 text-[13.5px] font-semibold text-[#1C2027]">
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
                ? "border-[#E85D75]"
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

      <p className="mb-2 text-[13.5px] font-semibold text-[#1C2027]">
        หรืออัปโหลดไฟล์ใหม่
      </p>

      <input
        type="file"
        accept="image/*,video/*"
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          setUploadedFile(file);
          if (file) {
            setSelectedAssetId(null);
          }
        }}
        className="mb-4 text-[12.5px] text-[#8A8577]"
      />

      <p className="mb-1.5 text-[13.5px] font-semibold text-[#1C2027]">
        สินค้าที่เกี่ยวข้อง (ถ้ามี)
      </p>

      <select
        value={selectedProductId ?? ""}
        onChange={(event) =>
          setSelectedProductId(Number(event.target.value) || null)
        }
        className="mb-4 w-full rounded-[14px] border border-[#E4DECC] bg-[#F5F2EA] px-3 py-2 text-[13px] text-[#1C2027]"
      >
        <option value="">-- ไม่ระบุ --</option>
        {products.map((product) => (
          <option key={product.id} value={product.id}>
            {product.name}
          </option>
        ))}
      </select>

      <p className="mb-1.5 text-[13.5px] font-semibold text-[#1C2027]">
        เลือก Facebook Page
      </p>

      <select
        value={selectedAccountId ?? ""}
        onChange={(event) =>
          setSelectedAccountId(Number(event.target.value) || null)
        }
        className="mb-4 w-full rounded-[14px] border border-[#E4DECC] bg-[#F5F2EA] px-3 py-2 text-[13px] text-[#1C2027]"
      >
        <option value="">-- เลือก Page --</option>
        {accounts.map((account) => (
          <option key={account.id} value={account.id}>
            {account.pageName}
          </option>
        ))}
      </select>

      {accounts.length === 0 && (
        <p className="mb-4 text-[12px] font-semibold text-[#B8863F]">
          ยังไม่ได้เชื่อมต่อ Facebook Page ไปที่หน้า Publishing
          เพื่อเชื่อมต่อก่อนนะคะ
        </p>
      )}

      <div className="mb-1.5 flex items-center justify-between">
        <p className="text-[13.5px] font-semibold text-[#1C2027]">
          แคปชั่น
        </p>

        <button
          type="button"
          onClick={() => void handleSuggestCaption()}
          disabled={isSuggestingCaption}
          className="text-[12px] font-semibold text-[#E85D75] disabled:opacity-50"
        >
          {isSuggestingCaption
            ? "กำลังคิด..."
            : "AI ช่วยคิดแคปชั่น (ฟรี)"}
        </button>
      </div>

      <textarea
        value={caption}
        onChange={(event) => setCaption(event.target.value)}
        rows={3}
        placeholder="เขียนแคปชั่นโพสต์..."
        className="mb-4 w-full rounded-[14px] border border-[#E4DECC] bg-[#F5F2EA] px-3 py-2 text-[13px] text-[#1C2027]"
      />

      <button
        type="button"
        onClick={() => void handlePost()}
        disabled={postResult.status === "posting"}
        className="rounded-[14px] bg-[#E85D75] px-5 py-2.5 text-[13.5px] font-semibold text-white disabled:opacity-50"
      >
        {postResult.status === "posting" ? "กำลังโพสต์..." : "โพสต์"}
      </button>

      {postResult.status === "success" && (
        <p className="mt-3 text-[12.5px] font-semibold text-[#E85D75]">
          โพสต์สำเร็จค่ะ (Facebook Post ID: {postResult.facebookPostId})
        </p>
      )}

      {postResult.status === "error" && (
        <p className="mt-3 text-[12.5px] font-semibold text-[#C0405C]">
          {postResult.message}
        </p>
      )}
    </div>
  );
}
