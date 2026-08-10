"use client";

import { useRouter } from "next/navigation";
import type { ChangeEvent, FormEvent } from "react";
import { useState } from "react";

import {
  COMPANY_LOGO_OPTIONS,
  type CompanyLogoKey,
} from "@/lib/company-logo";
import type {
  CompanyAssetKind,
  CompanyInfo,
} from "@/lib/owner-tenant";

type CompanyInfoFormProps = {
  initial: CompanyInfo;
};

type SaveResponse = {
  ok?: boolean;
  error?: string;
  message?: string;
};

type UploadResponse = {
  ok?: boolean;
  url?: string;
  error?: string;
  message?: string;
};

const ASSET_UPLOAD_LABELS: Record<
  CompanyAssetKind,
  { title: string; hint: string }
> = {
  logo: {
    title: "อัปโหลดโลโก้จริงของร้าน",
    hint: "ไฟล์ PNG, JPG หรือ WEBP ไม่เกิน 5 MB — เมื่ออัปโหลดแล้วจะใช้แทนไอคอนสำเร็จรูปด้านบนทันที",
  },
  signature: {
    title: "ลายเซ็น",
    hint: "ไฟล์ PNG, JPG หรือ WEBP ไม่เกิน 5 MB",
  },
  stamp: {
    title: "ตราประทับ",
    hint: "ไฟล์ PNG, JPG หรือ WEBP ไม่เกิน 5 MB",
  },
};

function CompanyAssetUpload({
  kind,
  initialUrl,
}: {
  kind: CompanyAssetKind;
  initialUrl: string | null;
}) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl);
  const [isUploading, setIsUploading] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { title, hint } = ASSET_UPLOAD_LABELS[kind];

  async function handleFileChange(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    setError(null);
    setIsUploading(true);

    try {
      const formData = new FormData();
      formData.append("kind", kind);
      formData.append("file", file);

      const response = await fetch(
        "/api/app/company/assets",
        { method: "POST", body: formData },
      );

      const body = (await response.json()) as UploadResponse;

      if (!response.ok || !body.ok || !body.url) {
        throw new Error(
          body.message || body.error || "อัปโหลดไม่สำเร็จ",
        );
      }

      setUrl(body.url);
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างอัปโหลด",
      );
    } finally {
      setIsUploading(false);
    }
  }

  async function handleRemove() {
    setError(null);
    setIsRemoving(true);

    try {
      const response = await fetch(
        `/api/app/company/assets?kind=${kind}`,
        { method: "DELETE" },
      );

      const body = (await response.json()) as UploadResponse;

      if (!response.ok || !body.ok) {
        throw new Error(
          body.message || body.error || "ลบรูปไม่สำเร็จ",
        );
      }

      setUrl(null);
      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างลบรูป",
      );
    } finally {
      setIsRemoving(false);
    }
  }

  const isBusy = isUploading || isRemoving;

  return (
    <div className="mt-3 flex items-start gap-3">
      {url ? (
        <img
          src={url}
          alt={title}
          className="h-14 w-14 shrink-0 rounded-lg border border-owner-border object-cover"
        />
      ) : null}

      <div>
        <p className="text-[12.5px] font-bold text-owner-ink-2">
          {title}
        </p>
        <p className="mt-0.5 text-xs text-owner-muted">{hint}</p>

        <div className="mt-2 flex items-center gap-2.5">
          <label
            className={[
              "inline-flex min-h-9 cursor-pointer items-center justify-center rounded-[10px] border border-owner-border px-3.5 text-[12.5px] font-bold text-owner-ink-2 hover:bg-owner-plane",
              isBusy ? "pointer-events-none opacity-60" : "",
            ].join(" ")}
          >
            {isUploading
              ? "กำลังอัปโหลด..."
              : url
                ? "เปลี่ยนรูป"
                : "อัปโหลดรูป"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => void handleFileChange(event)}
              disabled={isBusy}
              className="sr-only"
            />
          </label>

          {url ? (
            <button
              type="button"
              onClick={() => void handleRemove()}
              disabled={isBusy}
              className="text-[12.5px] font-semibold text-owner-critical hover:underline disabled:opacity-60"
            >
              {isRemoving ? "กำลังลบ..." : "ลบรูป"}
            </button>
          ) : null}
        </div>

        {error ? (
          <p className="mt-1.5 text-xs font-semibold text-owner-critical">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export default function CompanyInfoForm({
  initial,
}: CompanyInfoFormProps) {
  const router = useRouter();

  const [tenantName, setTenantName] = useState(initial.tenantName);
  const [contactPhone, setContactPhone] = useState(
    initial.contactPhone ?? "",
  );
  const [contactEmail, setContactEmail] = useState(
    initial.contactEmail ?? "",
  );
  const [taxId, setTaxId] = useState(initial.taxId ?? "");
  const [address, setAddress] = useState(initial.address ?? "");
  const [logoKey, setLogoKey] = useState<CompanyLogoKey>(
    initial.logoKey,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedName = tenantName.trim();

    if (!trimmedName) {
      setError("กรุณาระบุชื่อบริษัท / ชื่อร้าน");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    setSavedAt(null);

    try {
      const response = await fetch("/api/app/company", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantName: trimmedName,
          contactPhone: contactPhone.trim() || null,
          contactEmail: contactEmail.trim() || null,
          taxId: taxId.trim() || null,
          address: address.trim() || null,
          logoKey,
        }),
      });

      const body = (await response.json()) as SaveResponse;

      if (!response.ok || !body.ok) {
        throw new Error(
          body.message || body.error || "บันทึกข้อมูลไม่สำเร็จ",
        );
      }

      setSavedAt(Date.now());
      router.refresh();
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

  return (
    <form onSubmit={handleSubmit}>
      <div>
        <label className="block text-[12.5px] font-bold text-owner-ink-2">
          โลโก้บริษัท
        </label>

        <div className="mt-2 flex gap-2.5">
          {COMPANY_LOGO_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setLogoKey(option.key)}
              disabled={isSubmitting}
              aria-pressed={logoKey === option.key}
              aria-label={`เลือกโลโก้ ${option.emoji}`}
              className={[
                "flex h-11 w-11 items-center justify-center rounded-full text-lg",
                logoKey === option.key
                  ? "ring-2 ring-offset-2 ring-owner-brand-dark"
                  : "opacity-70 hover:opacity-100",
              ].join(" ")}
              style={{ background: option.color }}
            >
              {option.emoji}
            </button>
          ))}
        </div>

        <p className="mt-2 text-xs text-owner-muted">
          เปลี่ยนโลโก้แล้วกดบันทึกข้อมูล มุมขวาบนของทุกหน้าจะเปลี่ยนตามค่ะ
        </p>

        <CompanyAssetUpload
          kind="logo"
          initialUrl={initial.logoUrl}
        />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="tenantName"
            className="block text-[12.5px] font-bold text-owner-ink-2"
          >
            ชื่อบริษัท / ชื่อร้าน
          </label>
          <input
            id="tenantName"
            type="text"
            value={tenantName}
            onChange={(event) => setTenantName(event.target.value)}
            disabled={isSubmitting}
            className="mt-1.5 min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>

        <div>
          <label
            htmlFor="contactPhone"
            className="block text-[12.5px] font-bold text-owner-ink-2"
          >
            เบอร์โทรติดต่อ
          </label>
          <input
            id="contactPhone"
            type="text"
            value={contactPhone}
            onChange={(event) => setContactPhone(event.target.value)}
            disabled={isSubmitting}
            placeholder="081-234-5678"
            className="mt-1.5 min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>

        <div>
          <label
            htmlFor="contactEmail"
            className="block text-[12.5px] font-bold text-owner-ink-2"
          >
            อีเมล
          </label>
          <input
            id="contactEmail"
            type="text"
            value={contactEmail}
            onChange={(event) => setContactEmail(event.target.value)}
            disabled={isSubmitting}
            placeholder="shop@example.com"
            className="mt-1.5 min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>

        <div>
          <label
            htmlFor="taxId"
            className="block text-[12.5px] font-bold text-owner-ink-2"
          >
            เลขประจำตัวผู้เสียภาษี
          </label>
          <input
            id="taxId"
            type="text"
            value={taxId}
            onChange={(event) => setTaxId(event.target.value)}
            disabled={isSubmitting}
            placeholder="1-2345-67890-12-3"
            className="mt-1.5 min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>

        <div className="sm:col-span-2">
          <label
            htmlFor="address"
            className="block text-[12.5px] font-bold text-owner-ink-2"
          >
            ที่อยู่
          </label>
          <input
            id="address"
            type="text"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            disabled={isSubmitting}
            className="mt-1.5 min-h-10 w-full rounded-[10px] border border-owner-border bg-white px-3.5 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
        </div>
      </div>

      <div className="mt-5 border-t border-owner-grid pt-5">
        <p className="text-[12.5px] font-bold text-owner-ink-2">
          ลายเซ็นและตราประทับ
        </p>
        <p className="mt-0.5 text-xs text-owner-muted">
          สำหรับใช้ในเอกสารของร้านในอนาคต
        </p>

        <div className="mt-1 grid grid-cols-1 gap-5 sm:grid-cols-2">
          <CompanyAssetUpload
            kind="signature"
            initialUrl={initial.signatureUrl}
          />
          <CompanyAssetUpload
            kind="stamp"
            initialUrl={initial.stampUrl}
          />
        </div>
      </div>

      {error ? (
        <p className="mt-4 text-[12.5px] font-semibold text-owner-critical">
          {error}
        </p>
      ) : null}

      {savedAt && !error ? (
        <p className="mt-4 text-[12.5px] font-semibold text-owner-good">
          บันทึกข้อมูลแล้วค่ะ
        </p>
      ) : null}

      <div className="mt-4">
        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex min-h-10 items-center justify-center rounded-[10px] bg-owner-brand px-5 text-[13px] font-bold text-white hover:bg-owner-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? "กำลังบันทึก..." : "บันทึกข้อมูล"}
        </button>
      </div>
    </form>
  );
}
