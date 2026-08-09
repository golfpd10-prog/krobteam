"use client";

import { useEffect, useRef, useState } from "react";

import {
  BRAND_TONE_LABEL,
  BRAND_TONE_VALUES,
  MAX_BRAND_KEYWORDS,
  MAX_KEYWORD_LENGTH,
  type BrandIdentity,
  type BrandTone,
} from "@/lib/brand-identity-types";

type SaveStatus = "idle" | "saving" | "saved" | "error";

// Round 6 P1-5, confirmed via mockup: tone-of-voice preset grid, target-
// audience textarea, removable brand-keyword chips, a live preview card
// with a regenerate button, and auto-save (no manual save button anywhere
// on this tab). Every field saves itself via PATCH
// /api/app/company/brand-identity the moment it changes -- discrete
// actions (picking a tone, adding/removing a keyword) save immediately,
// the free-text textarea debounces so it doesn't fire on every keystroke.
export default function BrandIdentityTab({
  tenantId,
  initial,
}: {
  tenantId: number;
  initial: BrandIdentity;
}) {
  const [toneOfVoice, setToneOfVoice] = useState<BrandTone | null>(
    initial.toneOfVoice,
  );
  const [targetAudience, setTargetAudience] = useState(
    initial.targetAudience ?? "",
  );
  const [keywords, setKeywords] = useState<string[]>(initial.brandKeywords);
  const [keywordDraft, setKeywordDraft] = useState("");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");

  const [preview, setPreview] = useState<string | null>(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const audienceDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  async function persist(update: Partial<BrandIdentity>) {
    setSaveStatus("saving");

    try {
      const response = await fetch("/api/app/company/brand-identity", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, ...update }),
      });

      setSaveStatus(response.ok ? "saved" : "error");
    } catch {
      setSaveStatus("error");
    }
  }

  function handleSelectTone(tone: BrandTone) {
    setToneOfVoice(tone);
    void persist({ toneOfVoice: tone });
  }

  function handleAudienceChange(value: string) {
    setTargetAudience(value);

    if (audienceDebounceRef.current) {
      clearTimeout(audienceDebounceRef.current);
    }

    audienceDebounceRef.current = setTimeout(() => {
      void persist({ targetAudience: value || null });
    }, 600);
  }

  useEffect(() => {
    return () => {
      if (audienceDebounceRef.current) {
        clearTimeout(audienceDebounceRef.current);
      }
    };
  }, []);

  function handleAddKeyword() {
    const trimmed = keywordDraft.trim();

    if (
      !trimmed ||
      trimmed.length > MAX_KEYWORD_LENGTH ||
      keywords.includes(trimmed) ||
      keywords.length >= MAX_BRAND_KEYWORDS
    ) {
      setKeywordDraft("");
      return;
    }

    const next = [...keywords, trimmed];

    setKeywords(next);
    setKeywordDraft("");
    void persist({ brandKeywords: next });
  }

  function handleRemoveKeyword(keyword: string) {
    const next = keywords.filter((k) => k !== keyword);

    setKeywords(next);
    void persist({ brandKeywords: next });
  }

  async function handleGeneratePreview() {
    if (!toneOfVoice) {
      setPreviewError("กรุณาเลือกโทนเสียงของแบรนด์ก่อน");
      return;
    }

    setIsGeneratingPreview(true);
    setPreviewError(null);

    try {
      const response = await fetch("/api/app/company/brand-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          toneOfVoice,
          targetAudience,
          brandKeywords: keywords,
        }),
      });

      const body = (await response.json()) as {
        preview?: string;
        error?: string;
      };

      if (!response.ok || !body.preview) {
        throw new Error(body.error || "สร้างตัวอย่างไม่สำเร็จ");
      }

      setPreview(body.preview);
    } catch (caughtError) {
      setPreviewError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างสร้างตัวอย่าง",
      );
    } finally {
      setIsGeneratingPreview(false);
    }
  }

  const saveStatusText: Record<SaveStatus, string> = {
    idle: "",
    saving: "กำลังบันทึก...",
    saved: "บันทึกแล้ว",
    error: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง",
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div className="text-[13px] font-bold text-owner-ink">
          โทนเสียงของแบรนด์
        </div>
        {saveStatus !== "idle" && (
          <span
            className="text-[11.5px]"
            style={{
              color: saveStatus === "error" ? "#D03B3B" : "#687292",
            }}
          >
            {saveStatusText[saveStatus]}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {BRAND_TONE_VALUES.map((tone) => (
          <button
            key={tone}
            type="button"
            onClick={() => handleSelectTone(tone)}
            className={[
              "rounded-[12px] border p-3.5 text-left text-[13px] font-semibold transition-colors",
              toneOfVoice === tone
                ? "border-owner-brand bg-owner-brand-soft text-owner-brand-dark"
                : "border-owner-border text-owner-ink hover:bg-owner-plane",
            ].join(" ")}
          >
            {BRAND_TONE_LABEL[tone]}
          </button>
        ))}
      </div>

      <div className="mt-6">
        <label htmlFor="targetAudience" className="block text-[13px] font-bold text-owner-ink">
          กลุ่มลูกค้าเป้าหมาย
        </label>
        <textarea
          id="targetAudience"
          rows={3}
          value={targetAudience}
          onChange={(event) => handleAudienceChange(event.target.value)}
          placeholder="เช่น คนทำงานวัย 25-35 ปีที่ใส่ใจสุขภาพผิว..."
          className="mt-1.5 w-full resize-y rounded-[10px] border border-owner-border bg-white px-3.5 py-2.5 text-sm leading-6 text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft"
        />
      </div>

      <div className="mt-6">
        <div className="text-[13px] font-bold text-owner-ink">
          คำที่แบรนด์ใช้เป็นประจำ
        </div>

        <div className="mt-2 flex flex-wrap gap-2">
          {keywords.map((keyword) => (
            <span
              key={keyword}
              className="inline-flex items-center gap-1.5 rounded-full bg-owner-plane px-3 py-1 text-[12.5px] font-medium text-owner-ink"
            >
              {keyword}
              <button
                type="button"
                onClick={() => handleRemoveKeyword(keyword)}
                aria-label={`ลบคำว่า ${keyword}`}
                className="text-owner-muted hover:text-owner-critical"
              >
                ✕
              </button>
            </span>
          ))}
        </div>

        <div className="mt-2.5 flex gap-2">
          <input
            type="text"
            value={keywordDraft}
            onChange={(event) => setKeywordDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleAddKeyword();
              }
            }}
            placeholder="พิมพ์คำแล้วกด Enter"
            disabled={keywords.length >= MAX_BRAND_KEYWORDS}
            className="min-h-9 flex-1 rounded-[10px] border border-owner-border bg-white px-3 text-sm text-owner-ink outline-none focus:border-owner-brand focus:ring-4 focus:ring-owner-brand-soft disabled:bg-owner-plane"
          />
          <button
            type="button"
            onClick={handleAddKeyword}
            disabled={
              !keywordDraft.trim() || keywords.length >= MAX_BRAND_KEYWORDS
            }
            className="rounded-[10px] border border-owner-border px-3.5 text-[12.5px] font-semibold text-owner-ink-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            + เพิ่ม
          </button>
        </div>
      </div>

      <div className="mt-6 rounded-[14px] border border-owner-border bg-owner-plane p-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-[13px] font-bold text-owner-ink">
            ตัวอย่างข้อความจากมะลิ
          </div>
          <button
            type="button"
            onClick={() => void handleGeneratePreview()}
            disabled={isGeneratingPreview}
            className="rounded-full bg-owner-brand px-3.5 py-1.5 text-[12px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isGeneratingPreview
              ? "กำลังสร้าง..."
              : preview
                ? "🔄 สร้างใหม่"
                : "สร้างตัวอย่าง"}
          </button>
        </div>

        {previewError ? (
          <p className="text-[12.5px] font-semibold text-owner-critical">
            {previewError}
          </p>
        ) : preview ? (
          <p className="text-[13.5px] leading-6 text-owner-ink">{preview}</p>
        ) : (
          <p className="text-[12.5px] text-owner-muted">
            เลือกโทนเสียงแล้วกด &quot;สร้างตัวอย่าง&quot; เพื่อดูว่ามะลิจะพูดแทนแบรนด์ของคุณแบบไหนค่ะ
          </p>
        )}
      </div>
    </div>
  );
}
