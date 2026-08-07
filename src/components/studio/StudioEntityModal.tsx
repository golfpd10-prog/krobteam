"use client";

import { useState } from "react";

// KrobStudio's own scoped palette -- deliberately arbitrary-value Tailwind
// classes (bg-[#hex]) rather than new tokens in globals.css/tailwind
// config, so this never touches the shared owner-* design system every
// other /app/* page uses. The literal hex values are duplicated across
// each Studio component file (Tailwind's JIT scanner needs the literal
// class string in each file, a shared "theme constants" module wouldn't be
// detected) -- kept identical everywhere by convention, documented once
// here. Re-pointed 2026-08-07 to the new mockup's blue/cyan/purple theme
// (see globals.css's --color-owner-* token comment for the full role
// mapping this followed; role names below kept from the original palette
// note even though the underlying hex changed):
//   PAPER (page bg) #F3F6FF / card #FFFFFF / border #DFE5F3
//   INK (main text) #101936 / MUTED (secondary text) #687292
//   ACCENT (was ROSE) #146BFF / accent-soft bg = owner-brand-soft token
//   GOOD (was TEAL, success) #0CA30C / WARNING (was GOLD) #C98500
//   CRITICAL (errors, was also ROSE in some spots -- see MarketplaceView.tsx's
//   reskin commit on why "brand" and "success"/"critical" needed splitting
//   once brand stopped being teal) #D03B3B
// The mockup's SIDEBAR (navy gradient) is its own outer app-nav icon rail
// concept, not the character/product cabinet -- that cabinet is white in
// the mockup, same as every other card here.
//
// SAFETY NOTE (added 2026-08-05 after a real ink-on-ink invisible-text bug
// hit Marketplace/Studio/Marketing/Billing simultaneously -- all copied
// from the same commit, a02f9d9): on <button> elements specifically,
// globals.css's unlayered `button { color: inherit; }` (~line 87) beats
// ANY Tailwind text-* utility class on a button, regardless of
// specificity -- the inherited text-owner-ink from layout.tsx's /app/*
// wrapper always wins instead. A Tailwind class like `text-[#F3F6FF]` on a
// <button> silently does nothing; it will render as ink text no matter
// what color the class says. Always set a <button>'s own text color via
// inline `style={{ color: "#..." }}`, never a text-* class -- inline
// styles bypass cascade layers entirely. This does NOT affect
// background-color (bg-* classes are fine), and does NOT affect non-button
// elements (div/span/a are unaffected by this rule).
// Convention for active-tab buttons app-wide: bg-[#146BFF] (ACCENT) + white
// (#FFFFFF) inline text color when active, #687292 (MUTED) inline text
// color when inactive -- see MarketplaceView.tsx, StudioView.tsx,
// MarketingView.tsx, BillingView.tsx for the pattern. This is a tab-only
// convention; other action buttons (e.g. StudioChatTab.tsx's send button)
// keep their own bg/text colors, just via the same inline-style technique.

export default function StudioEntityModal({
  title,
  onClose,
  onSubmit,
}: {
  title: string;
  onClose: () => void;
  onSubmit: (input: {
    name: string;
    description: string | null;
    referenceImageUrl: string | null;
  }) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [referenceImageUrl, setReferenceImageUrl] = useState<string | null>(
    null,
  );
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFileChange(file: File | null) {
    if (!file) {
      return;
    }

    setIsUploading(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/app/studio/upload", {
        method: "POST",
        body: formData,
      });

      const body = (await response.json()) as {
        url?: string;
        message?: string;
        error?: string;
      };

      if (response.ok && body.url) {
        setReferenceImageUrl(body.url);
      } else {
        setError(body.message ?? body.error ?? "อัปโหลดรูปไม่สำเร็จ");
      }
    } catch {
      setError("อัปโหลดรูปไม่สำเร็จ");
    } finally {
      setIsUploading(false);
    }
  }

  async function handleSubmit() {
    const trimmedName = name.trim();

    if (!trimmedName || isSubmitting) {
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await onSubmit({
        name: trimmedName,
        description: description.trim() || null,
        referenceImageUrl,
      });
    } catch {
      setError("บันทึกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[420px] rounded-[18px] border border-[#DFE5F3] bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="mb-4 text-[16px] font-bold text-[#101936]">
          {title}
        </h2>

        <label className="mb-1.5 block text-[12.5px] font-semibold text-[#101936]">
          ชื่อ
        </label>
        <input
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="mb-4 w-full rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3.5 py-2.5 text-[13.5px] text-[#101936] outline-none focus:border-[#146BFF]"
        />

        <label className="mb-1.5 block text-[12.5px] font-semibold text-[#101936]">
          คำอธิบาย (ถ้ามี)
        </label>
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={3}
          className="mb-4 w-full rounded-[14px] border border-[#DFE5F3] bg-[#F3F6FF] px-3.5 py-2.5 text-[13px] text-[#101936] outline-none focus:border-[#146BFF]"
        />

        <label className="mb-1.5 block text-[12.5px] font-semibold text-[#101936]">
          รูปอ้างอิง (ถ้ามี)
        </label>

        <input
          type="file"
          accept="image/*"
          disabled={isUploading}
          onChange={(event) =>
            void handleFileChange(event.target.files?.[0] ?? null)
          }
          className="mb-2 text-[12px] text-[#687292]"
        />

        {isUploading && (
          <p className="mb-3 text-[11.5px] text-[#687292]">
            กำลังอัปโหลด...
          </p>
        )}

        {referenceImageUrl && (
          <img
            src={referenceImageUrl}
            alt=""
            className="mb-3 h-20 w-20 rounded-[12px] border border-[#DFE5F3] object-cover"
          />
        )}

        {error && (
          <p className="mb-3 text-[12px] font-semibold text-[#D03B3B]">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          {/* color is inline on both buttons -- see this file's palette
              note above: globals.css's unlayered `button { color: inherit }`
              beats any Tailwind text-* class on a <button>. */}
          <button
            type="button"
            onClick={onClose}
            className="rounded-[14px] border border-[#DFE5F3] px-4 py-2 text-[13px] font-semibold"
            style={{ color: "#687292" }}
          >
            ยกเลิก
          </button>

          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={!name.trim() || isSubmitting || isUploading}
            className="rounded-[14px] bg-[#146BFF] px-4 py-2 text-[13px] font-semibold disabled:opacity-50"
            style={{ color: "#FFFFFF" }}
          >
            {isSubmitting ? "กำลังบันทึก..." : "บันทึก"}
          </button>
        </div>
      </div>
    </div>
  );
}
