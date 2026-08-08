"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useState } from "react";

import {
  PRODUCT_STATUS_LABELS,
} from "@/components/products/ProductStatusBadge";
import {
  MAX_PRODUCT_IMAGES,
  PRODUCT_CATEGORY_VALUES,
  PRODUCT_STATUS_VALUES,
  type Product,
  type ProductStatus,
} from "@/lib/product-types";

type ProductFormProps =
  | { mode: "create"; product?: undefined }
  | { mode: "edit"; product: Product };

type SaveResponse = {
  ok?: boolean;
  product?: { id: number };
  error?: string;
  message?: string;
};

type UploadResponse = {
  ok?: boolean;
  url?: string;
  error?: string;
  message?: string;
};

async function uploadProductMedia(
  file: File,
  kind: "image" | "video",
): Promise<string> {
  const formData = new FormData();
  formData.set("kind", kind);
  formData.set("file", file);

  const response = await fetch("/api/app/products/media", {
    method: "POST",
    body: formData,
  });

  const body = (await response.json()) as UploadResponse;

  if (!response.ok || !body.ok || !body.url) {
    throw new Error(body.message || body.error || "อัปโหลดไฟล์ไม่สำเร็จ");
  }

  return body.url;
}

export default function ProductForm(props: ProductFormProps) {
  const router = useRouter();
  const existing = props.mode === "edit" ? props.product : null;

  const [sku, setSku] = useState(existing?.sku ?? "");
  const [name, setName] = useState(existing?.name ?? "");
  const [category, setCategory] = useState(existing?.category ?? "");
  const [emoji] = useState(existing?.emoji ?? "📦");
  const [images, setImages] = useState<string[]>(existing?.images ?? []);
  const [fdaRegistrationNumber, setFdaRegistrationNumber] = useState(
    existing?.fdaRegistrationNumber ?? "",
  );
  const [videoUrl, setVideoUrl] = useState(existing?.videoUrl ?? "");
  const [price, setPrice] = useState(
    existing ? String(existing.price) : "",
  );
  const [stock, setStock] = useState(
    existing ? String(existing.stock) : "",
  );
  const [status, setStatus] = useState<ProductStatus>(
    existing?.status ?? "good",
  );
  const [description, setDescription] = useState(
    existing?.description ?? "",
  );
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isUploadingVideo, setIsUploadingVideo] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  async function handleAddImages(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) {
      return;
    }

    const files = Array.from(fileList).slice(
      0,
      MAX_PRODUCT_IMAGES - images.length,
    );

    if (files.length === 0) {
      return;
    }

    setIsUploadingImage(true);
    setError(null);

    try {
      const urls = await Promise.all(
        files.map((file) => uploadProductMedia(file, "image")),
      );

      setImages((prev) => [...prev, ...urls].slice(0, MAX_PRODUCT_IMAGES));
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "อัปโหลดรูปภาพไม่สำเร็จ",
      );
    } finally {
      setIsUploadingImage(false);
    }
  }

  function handleRemoveImage(index: number) {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }

  function handleMakeDisplayImage(index: number) {
    setImages((prev) => {
      if (index === 0) {
        return prev;
      }

      const next = [...prev];
      const [picked] = next.splice(index, 1);
      next.unshift(picked);

      return next;
    });
  }

  async function handleVideoChange(fileList: FileList | null) {
    const file = fileList?.[0];

    if (!file) {
      return;
    }

    setIsUploadingVideo(true);
    setError(null);

    try {
      const url = await uploadProductMedia(file, "video");
      setVideoUrl(url);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "อัปโหลดวิดีโอไม่สำเร็จ",
      );
    } finally {
      setIsUploadingVideo(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!sku.trim() || !name.trim() || !category.trim()) {
      setError("กรุณากรอก SKU ชื่อสินค้า และหมวดหมู่ให้ครบ");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setSavedAt(null);

    const payload = {
      sku: sku.trim(),
      name: name.trim(),
      category: category.trim(),
      emoji,
      price: Number(price),
      stock: Number(stock),
      status,
      description: description.trim() || null,
      images,
      fdaRegistrationNumber: fdaRegistrationNumber.trim() || null,
      videoUrl: videoUrl.trim() || null,
    };

    try {
      const response = await fetch(
        props.mode === "create"
          ? "/api/app/products"
          : `/api/app/products/${props.product.id}`,
        {
          method: props.mode === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      const body = (await response.json()) as SaveResponse;

      if (!response.ok || !body.ok || !body.product) {
        throw new Error(
          body.message || body.error || "บันทึกข้อมูลไม่สำเร็จ",
        );
      }

      if (props.mode === "create") {
        router.push(`/app/products/${body.product.id}`);
      } else {
        setSavedAt(Date.now());
        router.refresh();
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างบันทึกข้อมูล",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const inputClass =
    "mt-1.5 min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane";
  const labelClass = "block text-[12.5px] font-bold text-owner-ink-2";

  return (
    <form onSubmit={handleSubmit}>
      <div className="mb-2 text-[13px] font-bold text-owner-ink">
        ข้อมูลพื้นฐาน
      </div>

      <div className="mb-5">
        <label className={labelClass}>
          รูปภาพสินค้า{" "}
          <span className="font-normal text-owner-muted">
            (สูงสุด {MAX_PRODUCT_IMAGES} รูป, รูปแรก = รูปหน้าปกสินค้า)
          </span>
        </label>

        <div className="mt-2 flex flex-wrap gap-3">
          {images.map((url, index) => (
            <div
              key={url}
              className="relative h-20 w-20 overflow-hidden rounded-[10px] border-2"
              style={{
                borderColor: index === 0 ? "#146BFF" : "#DFE5F3",
              }}
            >
              <img
                src={url}
                alt=""
                className="h-full w-full object-cover"
              />
              {index === 0 ? (
                <span className="absolute left-0 top-0 rounded-br-[8px] bg-owner-brand px-1.5 py-0.5 text-[9px] font-bold text-white">
                  หน้าปก
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => handleMakeDisplayImage(index)}
                  className="absolute left-0 top-0 rounded-br-[8px] bg-black/50 px-1.5 py-0.5 text-[9px] font-semibold text-white hover:bg-owner-brand"
                >
                  ตั้งเป็นหน้าปก
                </button>
              )}
              <button
                type="button"
                onClick={() => handleRemoveImage(index)}
                aria-label="ลบรูปนี้"
                className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/50 text-[11px] font-bold text-white hover:bg-owner-critical"
              >
                ✕
              </button>
            </div>
          ))}

          {images.length < MAX_PRODUCT_IMAGES ? (
            <label
              className={[
                "flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed border-owner-border text-[11px] text-owner-muted hover:border-owner-brand",
                isUploadingImage ? "opacity-50" : "",
              ].join(" ")}
            >
              <span className="text-lg">＋</span>
              {isUploadingImage ? "กำลังอัปโหลด..." : "เพิ่มรูป"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                disabled={isUploadingImage || isSubmitting}
                onChange={(event) => {
                  void handleAddImages(event.target.files);
                  event.target.value = "";
                }}
                className="hidden"
              />
            </label>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="name" className={labelClass}>
            ชื่อสินค้า{" "}
            <span className="font-normal text-owner-muted">
              ({name.length}/25)
            </span>
          </label>
          <input
            id="name"
            type="text"
            value={name}
            maxLength={25}
            onChange={(event) => setName(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="sku" className={labelClass}>
            SKU
          </label>
          <input
            id="sku"
            type="text"
            value={sku}
            onChange={(event) => setSku(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="category" className={labelClass}>
            หมวดหมู่
          </label>
          <select
            id="category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          >
            <option value="" disabled>
              -- เลือกหมวดหมู่ --
            </option>
            {PRODUCT_CATEGORY_VALUES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="fdaRegistrationNumber" className={labelClass}>
            เลขจดแจ้ง อ.ย.{" "}
            <span className="font-normal text-owner-muted">
              (ถ้ามี)
            </span>
          </label>
          <input
            id="fdaRegistrationNumber"
            type="text"
            value={fdaRegistrationNumber}
            onChange={(event) =>
              setFdaRegistrationNumber(event.target.value)
            }
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="price" className={labelClass}>
            ราคา (บาท)
          </label>
          <input
            id="price"
            type="number"
            min="0"
            step="0.01"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="stock" className={labelClass}>
            จำนวนคงเหลือในสต็อก
          </label>
          <input
            id="stock"
            type="number"
            min="0"
            step="1"
            value={stock}
            onChange={(event) => setStock(event.target.value)}
            disabled={isSubmitting}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="status" className={labelClass}>
            สถานะ
          </label>
          <select
            id="status"
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as ProductStatus)
            }
            disabled={isSubmitting}
            className={inputClass}
          >
            {PRODUCT_STATUS_VALUES.map((value) => (
              <option key={value} value={value}>
                {PRODUCT_STATUS_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="description" className={labelClass}>
            รายละเอียดสินค้า
          </label>
          <textarea
            id="description"
            rows={4}
            value={description}
            onChange={(event) =>
              setDescription(event.target.value)
            }
            disabled={isSubmitting}
            className="mt-1.5 w-full resize-y rounded-[10px] border border-owner-border bg-white px-3.5 py-2.5 text-sm leading-6 text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>

        <div className="sm:col-span-2">
          <label className={labelClass}>
            วิดีโอ{" "}
            <span className="font-normal text-owner-muted">(ถ้ามี)</span>
          </label>
          {videoUrl ? (
            <div className="mt-1.5 flex items-center gap-2.5">
              <video
                src={videoUrl}
                controls
                className="h-20 rounded-[10px] border border-owner-border"
              />
              <button
                type="button"
                onClick={() => setVideoUrl("")}
                className="text-[12.5px] font-semibold text-owner-critical hover:underline"
              >
                ลบวิดีโอ
              </button>
            </div>
          ) : (
            <label className="mt-1.5 inline-flex w-fit cursor-pointer items-center rounded-[10px] border border-owner-border px-3.5 py-2 text-[13px] font-semibold text-owner-brand-dark hover:bg-owner-plane">
              {isUploadingVideo ? "กำลังอัปโหลด..." : "เลือกไฟล์วิดีโอ"}
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                disabled={isUploadingVideo || isSubmitting}
                onChange={(event) => {
                  void handleVideoChange(event.target.files);
                  event.target.value = "";
                }}
                className="hidden"
              />
            </label>
          )}
        </div>
      </div>

      {error ? (
        <p className="mt-4 text-[12.5px] font-semibold text-owner-critical">
          {error}
        </p>
      ) : null}

      {savedAt && !error ? (
        <p className="mt-4 text-[12.5px] font-semibold text-owner-good">
          บันทึกการแก้ไขแล้วค่ะ
        </p>
      ) : null}

      <div className="mt-4">
        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] bg-owner-brand px-5 text-[13px] font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting
            ? "กำลังบันทึก..."
            : props.mode === "create"
              ? "เพิ่มสินค้า"
              : "บันทึกการแก้ไข"}
        </button>
      </div>
    </form>
  );
}
