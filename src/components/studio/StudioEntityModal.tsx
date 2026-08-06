"use client";

import { useState } from "react";

// KrobStudio's own scoped palette, matched to the Owner-supplied mockup
// (krobstudio-chat-mockup.jsx) -- deliberately arbitrary-value Tailwind
// classes (bg-[#hex]) rather than new tokens in globals.css/tailwind
// config, so this never touches the shared owner-* design system every
// other /app/* page uses. The literal hex values are duplicated across
// each Studio component file (Tailwind's JIT scanner needs the literal
// class string in each file, a shared "theme constants" module wouldn't be
// detected) -- kept identical everywhere by convention, documented once
// here (names match the mockup's own JS constants):
//   PAPER (page bg) #F5F2EA / card #FFFFFF / border #E4DECC
//   INK (main text) #1C2027 / MUTED (secondary text) #8A8577
//   ROSE (accent) #E85D75 / rose-soft bg #FDF0F2
//   TEAL (success) #2F7A6E / GOLD (warning/highlight) #D4A657
// The mockup's SIDEBAR (#181C24, navy) is its own outer app-nav icon rail
// concept, not the character/product cabinet -- that cabinet is white in
// the mockup, same as every other card here.
//
// SAFETY NOTE (added 2026-08-05 after a real ink-on-ink invisible-text bug
// hit Marketplace/Studio/Marketing/Billing simultaneously -- all copied
// from the same commit, a02f9d9): on <button> elements specifically,
// globals.css's unlayered `button { color: inherit; }` (~line 87) beats
// ANY Tailwind text-* utility class on a button, regardless of
// specificity -- the inherited text-owner-ink from layout.tsx's /app/*
// wrapper always wins instead. A Tailwind class like `text-[#F5F2EA]` on a
// <button> silently does nothing; it will render as ink text no matter
// what color the class says. Always set a <button>'s own text color via
// inline `style={{ color: "#..." }}`, never a text-* class -- inline
// styles bypass cascade layers entirely. This does NOT affect
// background-color (bg-* classes are fine), and does NOT affect non-button
// elements (div/span/a are unaffected by this rule).
// Convention for active-tab buttons app-wide: bg-[#E85D75] (ROSE) + white
// (#FFFFFF) inline text color when active, #8A8577 (MUTED) inline text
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
        className="w-full max-w-[420px] rounded-[24px] border border-[#E4DECC] bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="mb-4 text-[16px] font-bold text-[#1C2027]">
          {title}
        </h2>

        <label className="mb-1.5 block text-[12.5px] font-semibold text-[#1C2027]">
          ชื่อ
        </label>
        <input
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="mb-4 w-full rounded-[14px] border border-[#E4DECC] bg-[#F5F2EA] px-3.5 py-2.5 text-[13.5px] text-[#1C2027] outline-none focus:border-[#E85D75]"
        />

        <label className="mb-1.5 block text-[12.5px] font-semibold text-[#1C2027]">
          คำอธิบาย (ถ้ามี)
        </label>
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={3}
          className="mb-4 w-full rounded-[14px] border border-[#E4DECC] bg-[#F5F2EA] px-3.5 py-2.5 text-[13px] text-[#1C2027] outline-none focus:border-[#E85D75]"
        />

        <label className="mb-1.5 block text-[12.5px] font-semibold text-[#1C2027]">
          รูปอ้างอิง (ถ้ามี)
        </label>

        <input
          type="file"
          accept="image/*"
          disabled={isUploading}
          onChange={(event) =>
            void handleFileChange(event.target.files?.[0] ?? null)
          }
          className="mb-2 text-[12px] text-[#8A8577]"
        />

        {isUploading && (
          <p className="mb-3 text-[11.5px] text-[#8A8577]">
            กำลังอัปโหลด...
          </p>
        )}

        {referenceImageUrl && (
          <img
            src={referenceImageUrl}
            alt=""
            className="mb-3 h-20 w-20 rounded-[12px] border border-[#E4DECC] object-cover"
          />
        )}

        {error && (
          <p className="mb-3 text-[12px] font-semibold text-[#C0405C]">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[14px] border border-[#E4DECC] px-4 py-2 text-[13px] font-semibold text-[#8A8577]"
          >
            ยกเลิก
          </button>

          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={!name.trim() || isSubmitting || isUploading}
            className="rounded-[14px] bg-[#E85D75] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
          >
            {isSubmitting ? "กำลังบันทึก..." : "บันทึก"}
          </button>
        </div>
      </div>
    </div>
  );
}
