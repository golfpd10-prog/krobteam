"use client";

// Small building blocks shared by WebsiteContentForm.tsx and
// WebsiteExtraSections.tsx (the /dashboard/website admin form). Moved out
// of WebsiteContentForm.tsx unchanged apart from the optional props noted
// below (maxLength/placeholder/hint/id) so both files render identically.
import { useState } from "react";

export type UploadKind = "image" | "logo" | "video";

// Fired after a successful upload (an admin_audit_log row was written).
export const WEBSITE_AUDIT_CHANGED_EVENT = "krob:website-audit-changed";

export type UploadResult = {
  url: string;
  poster?: string;
};

export function updateAt<T>(list: T[], index: number, patch: Partial<T>): T[] {
  return list.map((item, i) => (i === index ? { ...item, ...patch } : item));
}

export function removeAt<T>(list: T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) {
    return list;
  }

  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

async function uploadFile(
  kind: UploadKind,
  file: File,
): Promise<UploadResult> {
  const formData = new FormData();
  formData.append("kind", kind);
  formData.append("file", file);

  const response = await fetch("/api/dashboard/website/upload", {
    method: "POST",
    body: formData,
  });

  const body = (await response.json()) as UploadResult & {
    error?: string;
    message?: string;
  };

  if (!response.ok) {
    throw new Error(body.message || body.error || "อัปโหลดไม่สำเร็จ");
  }

  // Lets "ประวัติการแก้ไข" (WebsiteAuditHistory) pick up the new upload row.
  window.dispatchEvent(new Event(WEBSITE_AUDIT_CHANGED_EVENT));

  return body;
}

export function MediaThumb({
  path,
  kind,
}: {
  path: string;
  kind: "image" | "video";
}) {
  if (!path) {
    return (
      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 text-center text-[10px] text-slate-400">
        ไม่มีไฟล์
      </div>
    );
  }

  if (kind === "video") {
    // A silent thumbnail preview, not real video playback -- no caption
    // track needed.
    return (
      <video
        src={path}
        muted
        className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 object-cover"
      />
    );
  }

  return (
    // Admin-only content form, same convention as ProductForm.tsx
    // elsewhere in this codebase (arbitrary uploaded-at-runtime paths, not
    // a next/image loader candidate).
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={path}
      alt=""
      className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 object-cover"
    />
  );
}

export function MediaUploadButton({
  kind,
  label,
  accept,
  disabled,
  onUploaded,
  onError,
}: {
  kind: UploadKind;
  label: string;
  accept: string;
  disabled?: boolean;
  onUploaded: (result: UploadResult) => void;
  onError: (message: string) => void;
}) {
  const [isUploading, setIsUploading] = useState(false);

  async function handleChange(files: FileList | null) {
    const file = files?.[0];

    if (!file) {
      return;
    }

    setIsUploading(true);

    try {
      const result = await uploadFile(kind, file);
      onUploaded(result);
    } catch (error) {
      onError(error instanceof Error ? error.message : "อัปโหลดไม่สำเร็จ");
    } finally {
      setIsUploading(false);
    }
  }

  return (
    // `relative` contains the sr-only (position:absolute) input: without a
    // positioned ancestor it escapes <main>'s overflow-x-hidden and widens
    // the whole page on mobile.
    <label className="relative inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
      {isUploading ? "กำลังอัปโหลด..." : label}
      <input
        type="file"
        accept={accept}
        disabled={disabled || isUploading}
        onChange={(event) => {
          void handleChange(event.target.files);
          event.target.value = "";
        }}
        className="sr-only"
      />
    </label>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  maxLength,
  required,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  maxLength?: number;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div>
      <label className="block">
        <span className="text-xs font-semibold text-slate-600">
          {label}
          {required ? <span className="text-red-600"> *</span> : null}
        </span>
        <input
          type={type}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
          className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-950 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
        />
      </label>
      {hint ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function TextAreaField({
  label,
  value,
  onChange,
  rows = 3,
  placeholder,
  maxLength,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
  maxLength?: number;
  hint?: string;
}) {
  return (
    <div>
      <label className="block">
        <span className="text-xs font-semibold text-slate-600">{label}</span>
        <textarea
          value={value}
          rows={rows}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-950 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
        />
      </label>
      {hint ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function SectionCard({
  id,
  title,
  description,
  children,
}: {
  id?: string;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
    >
      <h2 className="text-base font-bold text-slate-950">{title}</h2>
      {description ? (
        <div className="mt-1 text-xs text-slate-500">{description}</div>
      ) : null}
      <div className="@container mt-4 space-y-4">{children}</div>
    </section>
  );
}

// globals.css has an unlayered `button { color: inherit }`, which beats
// Tailwind's layered text-color utilities on a <button> itself -- so the
// buttons below put their color on an inner <span> instead.
export function RemoveButton({
  onClick,
  label = "ลบ",
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-8 px-1 text-xs font-semibold hover:underline"
    >
      <span className="text-red-600">{label}</span>
    </button>
  );
}

export function MoveButtons({
  index,
  count,
  onMove,
}: {
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
}) {
  const base =
    "flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div className="flex gap-1">
      <button
        type="button"
        aria-label="เลื่อนขึ้น"
        title="เลื่อนขึ้น"
        disabled={index === 0}
        onClick={() => onMove(index, index - 1)}
        className={base}
      >
        <span className="text-slate-700">↑</span>
      </button>
      <button
        type="button"
        aria-label="เลื่อนลง"
        title="เลื่อนลง"
        disabled={index === count - 1}
        onClick={() => onMove(index, index + 1)}
        className={base}
      >
        <span className="text-slate-700">↓</span>
      </button>
    </div>
  );
}

export function AddButton({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="group text-xs font-semibold hover:underline disabled:cursor-not-allowed disabled:no-underline"
    >
      <span className="text-emerald-700 group-disabled:text-slate-400">
        {children}
      </span>
    </button>
  );
}
