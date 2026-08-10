"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useState } from "react";

import {
  PRODUCT_STATUS_LABELS,
} from "@/components/products/ProductStatusBadge";
import {
  buildVariantCombinations,
  MAX_PRODUCT_IMAGES,
  MAX_VARIANT_AXES,
  PACKAGE_WEIGHT_UNIT_LABEL,
  PRODUCT_CATEGORY_VALUES,
  PRODUCT_STATUS_VALUES,
  type PackageWeightUnit,
  type Product,
  type ProductStatus,
  type ProductVariant,
  type VariantAxis,
} from "@/lib/product-types";

const PACKAGE_WEIGHT_UNIT_VALUES: PackageWeightUnit[] = ["gram", "kilogram"];

type ProductFormProps =
  | { mode: "create"; product?: undefined; variants?: undefined }
  | { mode: "edit"; product: Product; variants: ProductVariant[] };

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

type VariantRowState = {
  // Existing DB id for a row loaded from the server, null for one just
  // generated client-side and not saved yet -- see syncVariants below,
  // which always deletes every id in the original `variants` prop then
  // recreates from whatever's in variantRows at submit time (simplest
  // correct approach given rows can be freely added/edited/regenerated,
  // rather than diffing individual row changes).
  id: number | null;
  label: string;
  optionLabel: string;
  optionValue: string;
  stock: string;
  price: string;
  promoPrice: string;
  sku: string;
  barcode: string;
};

function randomCode(length: number): string {
  // Excludes visually ambiguous characters (0/O, 1/I/L) -- this is printed
  // on physical labels/barcodes, has to be readable at a glance.
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";

  for (let i = 0; i < length; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }

  return out;
}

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
  const existingVariants = props.mode === "edit" ? props.variants : [];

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
  const [promoPrice, setPromoPrice] = useState(
    existing?.promoPrice !== null && existing?.promoPrice !== undefined
      ? String(existing.promoPrice)
      : "",
  );
  const [stock, setStock] = useState(
    existing ? String(existing.stock) : "",
  );
  const [barcode, setBarcode] = useState(existing?.barcode ?? "");
  const [packageWeight, setPackageWeight] = useState(
    existing?.packageWeight !== null && existing?.packageWeight !== undefined
      ? String(existing.packageWeight)
      : "",
  );
  const [packageWeightUnit, setPackageWeightUnit] =
    useState<PackageWeightUnit>(existing?.packageWeightUnit ?? "gram");
  const [codEnabled, setCodEnabled] = useState(
    existing?.codEnabled ?? false,
  );
  const [status, setStatus] = useState<ProductStatus>(
    existing?.status ?? "good",
  );
  const [description, setDescription] = useState(
    existing?.description ?? "",
  );

  const [hasVariants, setHasVariants] = useState(
    existingVariants.length > 0,
  );
  const [variantAxes, setVariantAxes] = useState<VariantAxis[]>([
    { name: "", values: [""] },
  ]);
  const [variantRows, setVariantRows] = useState<VariantRowState[]>(
    existingVariants.map((v) => ({
      id: v.id,
      label: `${v.optionLabel} ${v.optionValue}`,
      optionLabel: v.optionLabel,
      optionValue: v.optionValue,
      stock: String(v.stock),
      price: String(v.price),
      promoPrice: v.promoPrice !== null ? String(v.promoPrice) : "",
      sku: v.sku,
      barcode: v.barcode ?? "",
    })),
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

  function addAxis() {
    setVariantAxes((prev) =>
      prev.length >= MAX_VARIANT_AXES
        ? prev
        : [...prev, { name: "", values: [""] }],
    );
  }

  function removeAxis(index: number) {
    setVariantAxes((prev) => prev.filter((_, i) => i !== index));
  }

  function updateAxisName(index: number, axisName: string) {
    setVariantAxes((prev) =>
      prev.map((axis, i) => (i === index ? { ...axis, name: axisName } : axis)),
    );
  }

  function addAxisValue(axisIndex: number) {
    setVariantAxes((prev) =>
      prev.map((axis, i) =>
        i === axisIndex ? { ...axis, values: [...axis.values, ""] } : axis,
      ),
    );
  }

  function updateAxisValue(
    axisIndex: number,
    valueIndex: number,
    value: string,
  ) {
    setVariantAxes((prev) =>
      prev.map((axis, i) =>
        i === axisIndex
          ? {
              ...axis,
              values: axis.values.map((v, vi) =>
                vi === valueIndex ? value : v,
              ),
            }
          : axis,
      ),
    );
  }

  function removeAxisValue(axisIndex: number, valueIndex: number) {
    setVariantAxes((prev) =>
      prev.map((axis, i) =>
        i === axisIndex
          ? { ...axis, values: axis.values.filter((_, vi) => vi !== valueIndex) }
          : axis,
      ),
    );
  }

  function handleGenerateVariantRows() {
    const combinations = buildVariantCombinations(variantAxes);

    if (combinations.length === 0) {
      setError(
        "กรุณาระบุชื่อตัวเลือกสินค้าอย่างน้อย 1 ตัวเลือก พร้อมค่าตัวเลือกอย่างน้อย 1 ค่า",
      );
      return;
    }

    setError(null);
    setVariantRows(
      combinations.map((combo) => ({
        id: null,
        label: combo.label,
        optionLabel: combo.optionLabel,
        optionValue: combo.optionValue,
        stock: "0",
        price: "0",
        promoPrice: "",
        sku: "",
        barcode: "",
      })),
    );
  }

  function updateVariantRow(
    index: number,
    field: "stock" | "price" | "promoPrice" | "sku" | "barcode",
    value: string,
  ) {
    setVariantRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)),
    );
  }

  function removeVariantRow(index: number) {
    setVariantRows((prev) => prev.filter((_, i) => i !== index));
  }

  // Always deletes every variant id that existed when the form loaded, then
  // recreates from whatever's in variantRows right now -- simpler and more
  // robust than diffing individual row edits/additions/removals, and the
  // delete-before-create ordering means reusing the same SKU across a
  // regenerate never trips the tenant+sku unique constraint.
  async function syncVariants(productId: number) {
    await Promise.all(
      existingVariants.map((variant) =>
        fetch(`/api/app/products/${productId}/variants/${variant.id}`, {
          method: "DELETE",
        }),
      ),
    );

    if (!hasVariants) {
      return;
    }

    await Promise.all(
      variantRows.map((row) =>
        fetch(`/api/app/products/${productId}/variants`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            optionLabel: row.optionLabel,
            optionValue: row.optionValue,
            sku: row.sku.trim(),
            price: Number(row.price),
            promoPrice: row.promoPrice.trim()
              ? Number(row.promoPrice)
              : null,
            stock: Number(row.stock),
            barcode: row.barcode.trim() || null,
          }),
        }),
      ),
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!sku.trim() || !name.trim() || !category.trim()) {
      setError("กรุณากรอก SKU ชื่อสินค้า และหมวดหมู่ให้ครบ");
      return;
    }

    if (hasVariants && variantRows.length === 0) {
      setError("กรุณาสร้างตัวเลือกสินค้าอย่างน้อย 1 รายการ");
      return;
    }

    if (
      hasVariants &&
      variantRows.some((row) => !row.sku.trim())
    ) {
      setError("กรุณาระบุ SKU ให้ครบทุกตัวเลือกสินค้า");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setSavedAt(null);

    // Section 2 (ข้อมูลการขาย): when variants are on, the base product's
    // own price/stock/promo/barcode aren't shown/editable -- each variant
    // row carries the real numbers instead. Sent as 0/null here rather
    // than left as stale leftover values from before the toggle was
    // flipped on.
    const payload = {
      sku: sku.trim(),
      name: name.trim(),
      category: category.trim(),
      emoji,
      price: hasVariants ? 0 : Number(price),
      promoPrice: hasVariants
        ? null
        : promoPrice.trim()
          ? Number(promoPrice)
          : null,
      stock: hasVariants ? 0 : Number(stock),
      status,
      description: description.trim() || null,
      images,
      fdaRegistrationNumber: fdaRegistrationNumber.trim() || null,
      videoUrl: videoUrl.trim() || null,
      barcode: hasVariants ? null : barcode.trim() || null,
      packageWeight: packageWeight.trim() ? Number(packageWeight) : null,
      packageWeightUnit,
      codEnabled,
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

      const productId =
        props.mode === "create" ? body.product.id : props.product.id;

      await syncVariants(productId);

      if (props.mode === "create") {
        router.push(`/app/products/${productId}`);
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
  const smallInputClass =
    "min-h-9 w-full rounded-[8px] border border-owner-border bg-white px-2.5 text-[12.5px] text-owner-ink outline-none focus:border-owner-brand focus:ring-2 focus:ring-owner-brand-soft disabled:bg-owner-plane";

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
                className="sr-only"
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
          <label htmlFor="status" className={labelClass}>
            สถานะสต็อก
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
                className="sr-only"
              />
            </label>
          )}
        </div>
      </div>

      <div className="mb-2 mt-8 border-t border-owner-grid pt-5 text-[13px] font-bold text-owner-ink">
        ข้อมูลการขาย
      </div>

      <div className="mb-4 flex items-center justify-between rounded-[10px] border border-owner-border bg-owner-plane px-3.5 py-3">
        <div>
          <div className="text-[13px] font-semibold text-owner-ink">
            เพิ่มตัวเลือกสินค้า
          </div>
          <div className="text-[11.5px] text-owner-muted">
            เช่น สี, ไซส์ -- ปิดไว้ถ้าสินค้านี้ไม่มีตัวเลือกย่อย
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={hasVariants}
          onClick={() => setHasVariants((prev) => !prev)}
          disabled={isSubmitting}
          className="relative h-6 w-11 shrink-0 rounded-full transition-colors"
          style={{
            background: hasVariants ? "#146BFF" : "#DFE5F3",
          }}
        >
          <span
            className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all"
            style={{ left: hasVariants ? 22 : 2 }}
          />
        </button>
      </div>

      {!hasVariants ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="sku" className={labelClass}>
              SKU
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="sku"
                type="text"
                value={sku}
                onChange={(event) => setSku(event.target.value)}
                disabled={isSubmitting}
                className="min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
              />
              <button
                type="button"
                onClick={() => setSku(randomCode(8))}
                disabled={isSubmitting}
                aria-label="สุ่ม SKU"
                className="shrink-0 rounded-[10px] border border-owner-border px-3 text-[12.5px] font-semibold text-owner-brand-dark hover:bg-owner-plane"
              >
                สุ่ม
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="barcode" className={labelClass}>
              Barcode{" "}
              <span className="font-normal text-owner-muted">(ถ้ามี)</span>
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="barcode"
                type="text"
                value={barcode}
                onChange={(event) => setBarcode(event.target.value)}
                disabled={isSubmitting}
                className="min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
              />
              <button
                type="button"
                onClick={() => setBarcode(randomCode(8))}
                disabled={isSubmitting}
                aria-label="สุ่ม Barcode"
                className="shrink-0 rounded-[10px] border border-owner-border px-3 text-[12.5px] font-semibold text-owner-brand-dark hover:bg-owner-plane"
              >
                สุ่ม
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="stock" className={labelClass}>
              สต็อก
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
            <label htmlFor="price" className={labelClass}>
              ราคาขายปลีก (บาท)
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
            <label htmlFor="promoPrice" className={labelClass}>
              ราคาโปรโมชั่น{" "}
              <span className="font-normal text-owner-muted">(ถ้ามี)</span>
            </label>
            <input
              id="promoPrice"
              type="number"
              min="0"
              step="0.01"
              value={promoPrice}
              onChange={(event) => setPromoPrice(event.target.value)}
              disabled={isSubmitting}
              className={inputClass}
            />
          </div>
        </div>
      ) : (
        <div>
          <div className="rounded-[10px] border border-owner-border bg-owner-surface p-4">
            {variantAxes.map((axis, axisIndex) => (
              <div
                key={axisIndex}
                className="mb-3 rounded-[10px] border border-owner-grid p-3 last:mb-0"
              >
                <div className="mb-2 flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="ชื่อตัวเลือกสินค้า เช่น สี"
                    value={axis.name}
                    onChange={(event) =>
                      updateAxisName(axisIndex, event.target.value)
                    }
                    disabled={isSubmitting}
                    className={smallInputClass}
                  />
                  {variantAxes.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => removeAxis(axisIndex)}
                      className="shrink-0 text-[12px] font-semibold text-owner-critical hover:underline"
                    >
                      ลบ
                    </button>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-2">
                  {axis.values.map((value, valueIndex) => (
                    <div key={valueIndex} className="flex items-center gap-1">
                      <input
                        type="text"
                        placeholder="ค่าตัวเลือก เช่น แดง"
                        value={value}
                        onChange={(event) =>
                          updateAxisValue(
                            axisIndex,
                            valueIndex,
                            event.target.value,
                          )
                        }
                        disabled={isSubmitting}
                        className={[smallInputClass, "w-32"].join(" ")}
                      />
                      {axis.values.length > 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            removeAxisValue(axisIndex, valueIndex)
                          }
                          aria-label="ลบค่าตัวเลือกนี้"
                          className="text-[12px] font-semibold text-owner-critical"
                        >
                          ✕
                        </button>
                      ) : null}
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => addAxisValue(axisIndex)}
                    disabled={isSubmitting}
                    className="rounded-[8px] border border-dashed border-owner-border px-2.5 py-1.5 text-[12px] font-semibold text-owner-brand-dark hover:bg-owner-plane"
                  >
                    +เพิ่มตัวเลือก
                  </button>
                </div>
              </div>
            ))}

            <div className="mt-1 flex flex-wrap items-center gap-2">
              {variantAxes.length < MAX_VARIANT_AXES ? (
                <button
                  type="button"
                  onClick={addAxis}
                  disabled={isSubmitting}
                  className="rounded-[10px] border border-owner-border px-3.5 py-2 text-[12.5px] font-semibold text-owner-brand-dark hover:bg-owner-plane"
                >
                  + เพิ่มตัวเลือกสินค้า
                </button>
              ) : null}

              <button
                type="button"
                onClick={handleGenerateVariantRows}
                disabled={isSubmitting}
                className="rounded-[10px] bg-owner-brand px-3.5 py-2 text-[12.5px] font-bold text-white hover:bg-owner-brand-dark"
              >
                สร้างตัวเลือก
              </button>

              {variantRows.length > 0 ? (
                <span className="text-[11.5px] text-owner-muted">
                  การสร้างตัวเลือกใหม่จะแทนที่ตารางด้านล่างทั้งหมด
                </span>
              ) : null}
            </div>
          </div>

          {variantRows.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-owner-grid text-[11px] text-owner-ink-2">
                    <th className="py-2 font-semibold">ตัวเลือก</th>
                    <th className="py-2 font-semibold">สต็อก</th>
                    <th className="py-2 font-semibold">ราคาขายปลีก</th>
                    <th className="py-2 font-semibold">ราคาโปรโมชั่น</th>
                    <th className="py-2 font-semibold">SKU</th>
                    <th className="py-2 font-semibold">Barcode</th>
                    <th className="w-8 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {variantRows.map((row, index) => (
                    <tr
                      key={index}
                      className="border-b border-owner-grid last:border-b-0"
                    >
                      <td className="py-2 pr-2 font-semibold text-owner-ink">
                        {row.label}
                      </td>
                      <td className="py-2 pr-2">
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={row.stock}
                          disabled={isSubmitting}
                          onChange={(event) =>
                            updateVariantRow(index, "stock", event.target.value)
                          }
                          className={[smallInputClass, "w-20"].join(" ")}
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.price}
                          disabled={isSubmitting}
                          onChange={(event) =>
                            updateVariantRow(index, "price", event.target.value)
                          }
                          className={[smallInputClass, "w-24"].join(" ")}
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.promoPrice}
                          disabled={isSubmitting}
                          onChange={(event) =>
                            updateVariantRow(
                              index,
                              "promoPrice",
                              event.target.value,
                            )
                          }
                          className={[smallInputClass, "w-24"].join(" ")}
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <div className="flex gap-1">
                          <input
                            type="text"
                            value={row.sku}
                            disabled={isSubmitting}
                            onChange={(event) =>
                              updateVariantRow(index, "sku", event.target.value)
                            }
                            className={[smallInputClass, "w-24"].join(" ")}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateVariantRow(index, "sku", randomCode(8))
                            }
                            disabled={isSubmitting}
                            aria-label={`สุ่ม SKU ตัวเลือกที่ ${index + 1}`}
                            className="shrink-0 rounded-[8px] border border-owner-border px-2 text-[11px] font-semibold text-owner-brand-dark hover:bg-owner-plane"
                          >
                            สุ่ม
                          </button>
                        </div>
                      </td>
                      <td className="py-2 pr-2">
                        <div className="flex gap-1">
                          <input
                            type="text"
                            value={row.barcode}
                            disabled={isSubmitting}
                            onChange={(event) =>
                              updateVariantRow(
                                index,
                                "barcode",
                                event.target.value,
                              )
                            }
                            className={[smallInputClass, "w-24"].join(" ")}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateVariantRow(index, "barcode", randomCode(8))
                            }
                            disabled={isSubmitting}
                            aria-label={`สุ่ม Barcode ตัวเลือกที่ ${index + 1}`}
                            className="shrink-0 rounded-[8px] border border-owner-border px-2 text-[11px] font-semibold text-owner-brand-dark hover:bg-owner-plane"
                          >
                            สุ่ม
                          </button>
                        </div>
                      </td>
                      <td className="py-2">
                        <button
                          type="button"
                          onClick={() => removeVariantRow(index)}
                          aria-label="ลบตัวเลือกนี้"
                          disabled={isSubmitting}
                          className="text-owner-critical"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      )}

      <div className="mb-2 mt-8 border-t border-owner-grid pt-5 text-[13px] font-bold text-owner-ink">
        การจัดส่ง
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="packageWeight" className={labelClass}>
            น้ำหนักพัสดุ
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="packageWeight"
              type="number"
              min="0"
              step="0.001"
              value={packageWeight}
              onChange={(event) => setPackageWeight(event.target.value)}
              disabled={isSubmitting}
              className="min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
            />
            <select
              value={packageWeightUnit}
              onChange={(event) =>
                setPackageWeightUnit(event.target.value as PackageWeightUnit)
              }
              disabled={isSubmitting}
              className="min-h-10 shrink-0 rounded-[10px] border border-owner-border bg-white px-3 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
            >
              {PACKAGE_WEIGHT_UNIT_VALUES.map((unit) => (
                <option key={unit} value={unit}>
                  {PACKAGE_WEIGHT_UNIT_LABEL[unit]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={labelClass}>การเก็บเงินปลายทาง (COD)</label>
          <div className="mt-1.5 flex items-center gap-2.5 rounded-[10px] border border-owner-border bg-white px-3.5 py-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={codEnabled}
              onClick={() => setCodEnabled((prev) => !prev)}
              disabled={isSubmitting}
              className="relative h-6 w-11 shrink-0 rounded-full transition-colors"
              style={{ background: codEnabled ? "#146BFF" : "#DFE5F3" }}
            >
              <span
                className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all"
                style={{ left: codEnabled ? 22 : 2 }}
              />
            </button>
            <span className="text-[13px] text-owner-ink">
              {codEnabled ? "เปิดใช้งาน" : "ปิดใช้งาน"}
            </span>
          </div>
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
