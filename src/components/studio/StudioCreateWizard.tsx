"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import ConfirmDialog from "@/components/studio/ConfirmDialog";
import StudioEntityModal from "@/components/studio/StudioEntityModal";
import StudioProductCatalogModal from "@/components/studio/StudioProductCatalogModal";
import {
  IMAGE_GENERATION_CREDIT_COST,
  VIDEO_GENERATION_CREDIT_COST,
  type VideoDuration,
} from "@/lib/studio-generation-costs";
import {
  describeEnabledVideoDurations,
  ENABLED_VIDEO_DURATIONS,
  VIDEO_DURATION_CAPABILITIES,
} from "@/lib/studio-video-capabilities";

// Full rebuild of the แชท tab (Round 6: relabeled "สร้างรูป/วิดีโอ") into
// the mockup's step-wizard UX (Owner decision, Round 4 C2, 2026-08-08;
// expanded from 5 to 8 steps in Round 6 P1-4 -- see STEP_LABELS' comment
// for the new step order) -- replaces StudioChatTab.tsx's freeform
// chat-log interface. Reuses everything that was already real rather than
// starting over:
//   - Character/product pickers (Steps 1-2) pull the exact same
//     /api/app/studio/characters|products data StudioSidebar.tsx already
//     manages, and "+ เพิ่ม..." opens the same StudioEntityModal -- one
//     library, two places it's used from now, not a duplicate.
//   - Generation itself calls the same /api/krobstudio/chat endpoint
//     StudioChatTab.tsx used (generateAndReviewImageAsset for image, real
//     credit ledger) -- the wizard's structured picks (character/product/
//     composition/background/style/mood/format/extra details) are composed
//     into the "question" string that endpoint already expects, not a new
//     generation path. Video (2026-08-15) calls the same endpoint with
//     mode: "video" -- a real generation against whichever provider is
//     currently wired up (see veo-video-creator.ts), but only for the
//     tiers marked enabled in studio-video-capabilities.ts.
//   - Credit-cost badge and the remainingCredit<0 -> "เติมเครดิต" button
//     swap reuse the exact logic from the previous round's fix, unchanged.
// Composition/background/style/mood/format are fixed presets, not real
// entities -- there's no "scene"/"style" management system to pull from
// (unlike characters/products), matching the mockup's own preset-grid
// approach.

type StudioEntity = {
  id: number;
  name: string;
  description: string | null;
  referenceImageUrl: string | null;
};

// Duration options/pricing/availability now all come from
// studio-video-capabilities.ts (item #8, 2026-08-19 Studio fix pass) --
// this file used to hardcode "8 วินาทีเท่านั้น" as a literal string in
// three separate places with no shared source, and named the provider
// (Veo) directly in user-facing copy.

const COMPOSITION_OPTIONS: { key: string; label: string; hint: string }[] = [
  {
    key: "product-focus",
    label: "โฟกัสสินค้าเดี่ยว ๆ",
    hint: "เน้นตัวสินค้าเป็นจุดเด่นของภาพ",
  },
  {
    key: "held",
    label: "มีคนถือ/ใช้สินค้า",
    hint: "ให้คาแรกเตอร์ถือหรือกำลังใช้สินค้าอยู่",
  },
  {
    key: "flatlay",
    label: "วางบนพื้นผิวสวยงาม",
    hint: "จัดวางสินค้าแบบ flatlay หรือบนโต๊ะ",
  },
  {
    key: "lifestyle",
    label: "ฉากไลฟ์สไตล์ในร้าน",
    hint: "บรรยากาศหน้าร้านหรือการใช้งานจริง",
  },
];

const STYLE_OPTIONS: { key: string; label: string }[] = [
  { key: "minimal", label: "มินิมอล สะอาดตา" },
  { key: "premium", label: "หรูหรา พรีเมียม" },
  { key: "vibrant", label: "สดใส สนุกสนาน" },
  { key: "vintage", label: "วินเทจ อบอุ่น" },
];

// Round 6 P1-4 (confirmed via mockup): no exact preset list was given
// (unlike Brand Identity's P1-5, which named its 4 tones explicitly) --
// these follow the same key/label/hint shape as COMPOSITION_OPTIONS above
// and are picked to be a genuinely different axis from STYLE_OPTIONS
// (visual look) rather than overlapping it: this step is about the
// physical scene behind the subject.
const BACKGROUND_OPTIONS: { key: string; label: string; hint: string }[] = [
  {
    key: "studio",
    label: "สตูดิโอพื้นเรียบ",
    hint: "พื้นหลังเรียบสีเดียว เน้นตัวสินค้าเป็นหลัก",
  },
  {
    key: "cafe",
    label: "คาเฟ่ / ร้านอาหาร",
    hint: "บรรยากาศร้านกาแฟหรือร้านอาหาร",
  },
  {
    key: "outdoor",
    label: "กลางแจ้ง ธรรมชาติ",
    hint: "ฉากกลางแจ้ง แสงธรรมชาติ",
  },
  {
    key: "home",
    label: "ในบ้าน บรรยากาศอบอุ่น",
    hint: "มุมในบ้านหรือไลฟ์สไตล์ประจำวัน",
  },
];

// Round 6 P1-4 (confirmed via mockup): this step is about the tone/feel a
// character conveys (voice, expression, energy) -- a different axis again
// from both STYLE_OPTIONS (visual look) and BACKGROUND_OPTIONS (scene).
const MOOD_OPTIONS: { key: string; label: string }[] = [
  { key: "cheerful", label: "สดใส ร่าเริง" },
  { key: "warm", label: "อบอุ่น เป็นกันเอง" },
  { key: "confident", label: "มั่นใจ หรูหรา" },
  { key: "energetic", label: "กระตือรือร้น มีพลัง" },
];

const FORMAT_OPTIONS: { key: string; label: string }[] = [
  { key: "square", label: "สี่เหลี่ยมจัตุรัส (1:1)" },
  { key: "portrait", label: "แนวตั้ง (4:5)" },
  { key: "landscape", label: "แนวนอน (16:9)" },
];

type WizardStepKey = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

// Round 6 (Owner confirmed): "รูปแบบ" -> "ขนาด" (step 7, unchanged
// position/meaning -- still the aspect-ratio picker, FORMAT_OPTIONS).
// Steps 4 (พื้นหลัง) and 6 (การพูดและมูดอารมณ์) are new (P1-4) -- placed
// next to the existing step each is closest in kind to (พื้นหลัง next to
// องค์ประกอบภาพ, both about the physical scene; การพูดและมูดอารมณ์ next to
// สไตล์ที่อยากได้, both about tone/feel) since no mockup-confirmed step
// order was given for exactly where they slot in. Step 8
// (รายละเอียดเพิ่มเติม, the Owner's "ช่องที่ 6" free-text field from an
// earlier conversation) is last, a catch-all for anything the presets
// above don't cover.
const STEP_LABELS: Record<WizardStepKey, string> = {
  1: "เลือกคาแรกเตอร์",
  2: "เลือกสินค้า",
  3: "องค์ประกอบภาพที่ต้องการ",
  4: "พื้นหลัง",
  5: "สไตล์ที่อยากได้",
  6: "การพูดและมูดอารมณ์",
  7: "ขนาด",
  8: "รายละเอียดเพิ่มเติม",
};

export default function StudioCreateWizard({
  tenantId,
  onAssetCreated,
  balance,
}: {
  tenantId: number;
  onAssetCreated: () => void;
  balance: number | null;
}) {
  const [contentType, setContentType] = useState<"image" | "video">("image");
  const [characters, setCharacters] = useState<StudioEntity[]>([]);
  const [products, setProducts] = useState<StudioEntity[]>([]);
  const [characterId, setCharacterId] = useState<number | null>(null);
  const [productId, setProductId] = useState<number | null>(null);
  const [composition, setComposition] = useState(COMPOSITION_OPTIONS[0].key);
  const [background, setBackground] = useState(BACKGROUND_OPTIONS[0].key);
  const [style, setStyle] = useState(STYLE_OPTIONS[0].key);
  const [mood, setMood] = useState(MOOD_OPTIONS[0].key);
  const [format, setFormat] = useState<string | null>(null);
  const [extraDetails, setExtraDetails] = useState("");
  const [videoDuration, setVideoDuration] = useState<VideoDuration>("8");
  const [openStep, setOpenStep] = useState<WizardStepKey | null>(1);
  // Item #5 (2026-08-19): "generate" opens this confirmation instead of
  // generating immediately -- cost is shown again here before the credit
  // is actually spent. Kept open for the full handleGenerate() duration
  // (isConfirming={isGenerating} below) rather than closing right away,
  // so the confirm button's loading state is real, not a one-frame flash.
  const [isGenerateConfirmOpen, setIsGenerateConfirmOpen] = useState(false);
  const [addEntityType, setAddEntityType] = useState<
    "character" | "product" | null
  >(null);
  // Separate from addEntityType -- this opens the real-catalog browse/
  // search modal (StudioProductCatalogModal), not StudioEntityModal's
  // manual-entry form. See this feature's own investigation, 2026-08-17:
  // the two were previously conflated behind one button that only ever
  // did the manual-entry half.
  const [isProductCatalogOpen, setIsProductCatalogOpen] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [resultAssetUrl, setResultAssetUrl] = useState<string | null>(null);
  // Tracks which kind of file resultAssetUrl actually is, independent of
  // contentType -- contentType can change while a previous result is still
  // showing (e.g. Owner switches the toggle after generating an image),
  // so the result preview must remember what it generated, not read the
  // current toggle state.
  const [resultAssetType, setResultAssetType] = useState<
    "image" | "video" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  // Real elapsed-time counter, not a fake progress bar -- Veo's own
  // long-running-operation object only ever reports done: true/false (no
  // percentage), so a percentage bar here would itself be a lie. Ticks
  // while a video request is in flight; the single /api/krobstudio/chat
  // call blocks server-side through the full plan -> generate -> poll ->
  // download chain (observed 60-100s live, 2026-08-15) before responding,
  // so this is the only honest signal available client-side.
  const [videoElapsedSeconds, setVideoElapsedSeconds] = useState(0);

  // Script-review flow (video only, 2026-08-16) -- optional, off by
  // default so the one-shot flow above is completely unchanged when this
  // is off. reviewScriptEnabled is the seller's toggle; pendingScript is
  // the plan awaiting approval (null = not currently reviewing anything).
  // Free to generate/revise -- see the chat route's script-review branch,
  // which never touches credits -- only handleApproveScript below spends
  // any.
  const [reviewScriptEnabled, setReviewScriptEnabled] = useState(false);
  const [pendingScript, setPendingScript] = useState<string | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isRevisingScript, setIsRevisingScript] = useState(false);
  const [revisionDraft, setRevisionDraft] = useState("");

  useEffect(() => {
    if (!isGenerating || contentType !== "video") {
      return;
    }

    const interval = setInterval(() => {
      setVideoElapsedSeconds((seconds) => seconds + 1);
    }, 1000);

    return () => clearInterval(interval);
  }, [isGenerating, contentType]);

  // Item #3 (2026-08-19 Studio fix pass): no auto-select-first anymore --
  // "ไม่ใช้คาแรกเตอร์"/"ไม่ใช้สินค้า" is the real default (characterId/
  // productId start at null and STAY null unless the seller explicitly
  // picks something). selectId is passed only right after the seller
  // explicitly creates a new entity via "+ เพิ่ม..." (StudioEntityModal's
  // onSubmit below) -- selecting what they just explicitly asked to
  // create is not the same thing as silently defaulting to whatever
  // happened to load first.
  async function loadCharacters(selectId?: number) {
    const response = await fetch(
      `/api/app/studio/characters?tenantId=${tenantId}`,
      { cache: "no-store" },
    );

    if (response.ok) {
      const body = (await response.json()) as { characters: StudioEntity[] };
      setCharacters(body.characters);

      if (selectId !== undefined) {
        setCharacterId(selectId);
      }
    }
  }

  async function loadProducts(selectId?: number) {
    const response = await fetch(
      `/api/app/studio/products?tenantId=${tenantId}`,
      { cache: "no-store" },
    );

    if (response.ok) {
      const body = (await response.json()) as { products: StudioEntity[] };
      setProducts(body.products);

      if (selectId !== undefined) {
        setProductId(selectId);
      }
    }
  }

  useEffect(() => {
    let isCancelled = false;

    async function loadInitial() {
      const [charactersResponse, productsResponse] = await Promise.all([
        fetch(`/api/app/studio/characters?tenantId=${tenantId}`, {
          cache: "no-store",
        }),
        fetch(`/api/app/studio/products?tenantId=${tenantId}`, {
          cache: "no-store",
        }),
      ]);

      if (isCancelled) {
        return;
      }

      if (charactersResponse.ok) {
        const body = (await charactersResponse.json()) as {
          characters: StudioEntity[];
        };

        if (!isCancelled) {
          setCharacters(body.characters);
        }
      }

      if (productsResponse.ok) {
        const body = (await productsResponse.json()) as {
          products: StudioEntity[];
        };

        if (!isCancelled) {
          setProducts(body.products);
        }
      }
    }

    void loadInitial();

    return () => {
      isCancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const selectedCharacter =
    characters.find((c) => c.id === characterId) ?? null;
  const selectedProduct = products.find((p) => p.id === productId) ?? null;
  const selectedComposition =
    COMPOSITION_OPTIONS.find((c) => c.key === composition) ??
    COMPOSITION_OPTIONS[0];
  const selectedBackground =
    BACKGROUND_OPTIONS.find((b) => b.key === background) ??
    BACKGROUND_OPTIONS[0];
  const selectedStyle =
    STYLE_OPTIONS.find((s) => s.key === style) ?? STYLE_OPTIONS[0];
  const selectedMood =
    MOOD_OPTIONS.find((m) => m.key === mood) ?? MOOD_OPTIONS[0];

  // null balance = still loading. Video's cost is shown for real (Owner
  // decided: build the full duration/credit UI now) even though
  // generating a video isn't wired up yet -- see the honest stub in the
  // credit-summary bar below, which is what actually prevents a video
  // "generate" click from charging anything.
  const creditCost =
    contentType === "image"
      ? IMAGE_GENERATION_CREDIT_COST
      : VIDEO_GENERATION_CREDIT_COST[videoDuration];
  const remainingCredit = balance === null ? null : balance - creditCost;
  const hasInsufficientCredit =
    remainingCredit !== null && remainingCredit < 0;
  // Item #5 (2026-08-19): balance hasn't loaded yet -- distinct from
  // hasInsufficientCredit (which was previously false in this state too,
  // since remainingCredit was also null -- silently NOT blocking the
  // generate button while the real balance was still unknown).
  const isCreditBalanceLoading = balance === null;

  // Item #4/#5 (2026-08-19): "สรุปก่อนสร้าง" -- shown both in the right-hand
  // panel (replacing the old bare emoji+product placeholder, which was
  // mislabeled "ตัวอย่าง"/"Preview" despite never having rendered anything
  // real) and again inside the generate-confirmation dialog, from this one
  // computed list so the two can never drift out of sync.
  const summaryFields: { label: string; value: string }[] = [
    { label: "ประเภทงาน", value: contentType === "video" ? "วิดีโอ" : "รูปภาพ" },
    ...(contentType === "video"
      ? [
          {
            label: "ความยาววิดีโอ",
            value:
              VIDEO_DURATION_CAPABILITIES.find((c) => c.key === videoDuration)
                ?.label ?? videoDuration,
          },
        ]
      : []),
    { label: "คาแรกเตอร์", value: selectedCharacter?.name ?? "ไม่ใช้คาแรกเตอร์" },
    { label: "สินค้า", value: selectedProduct?.name ?? "ไม่ใช้สินค้า" },
    { label: "องค์ประกอบภาพ", value: selectedComposition.label },
    { label: "พื้นหลัง", value: selectedBackground.label },
    { label: "สไตล์", value: selectedStyle.label },
    { label: "การพูดและมูดอารมณ์", value: selectedMood.label },
    {
      label: "ขนาด",
      value: format
        ? (FORMAT_OPTIONS.find((f) => f.key === format)?.label ?? "ยังไม่ได้ระบุ")
        : "ยังไม่ได้ระบุ",
    },
    { label: "เครดิตที่ต้องใช้", value: `${creditCost.toLocaleString("th-TH")} เครดิต` },
    {
      label: "เครดิตคงเหลือหลังสร้าง",
      value:
        remainingCredit === null
          ? "…"
          : `${remainingCredit.toLocaleString("th-TH")} เครดิต`,
    },
  ];

  // Structured wizard picks -> one natural-language prompt for the
  // existing /api/krobstudio/chat endpoint, which only ever accepted a
  // freeform "question" string -- this is the same generation path
  // StudioChatTab.tsx used, not a new one. Used for both image and video
  // (the video branch feeds this same composed prompt into its own
  // storyboard-plan step first, see the chat route's video branch).
  function buildPrompt(): string {
    const parts: string[] = [];

    if (selectedProduct) {
      parts.push(
        `ถ่ายภาพสินค้า "${selectedProduct.name}"${selectedProduct.description ? ` (${selectedProduct.description})` : ""}`,
      );
    }

    if (selectedCharacter) {
      parts.push(
        `มี "${selectedCharacter.name}" อยู่ในภาพด้วย${selectedCharacter.description ? ` (${selectedCharacter.description})` : ""}`,
      );
    }

    parts.push(selectedComposition.hint);
    parts.push(`ฉากหลัง ${selectedBackground.hint}`);
    parts.push(`สไตล์ภาพแบบ ${selectedStyle.label}`);
    parts.push(`อารมณ์และท่าทาง ${selectedMood.label}`);

    if (format) {
      const formatLabel = FORMAT_OPTIONS.find((f) => f.key === format)?.label;

      if (formatLabel) {
        parts.push(`อัตราส่วนภาพ ${formatLabel}`);
      }
    }

    if (extraDetails.trim()) {
      parts.push(extraDetails.trim());
    }

    return parts.join(" ");
  }

  // approvedStoryboard is only ever passed by handleApproveScript below
  // (the review-on flow, after the seller approves a plan) -- omitted, this
  // is the exact same one-shot request the review-off flow always sent.
  async function handleGenerate(approvedStoryboard?: string) {
    if (isGenerating || hasInsufficientCredit || isCreditBalanceLoading) {
      return;
    }

    setIsGenerating(true);
    setError(null);
    setResultAssetUrl(null);
    setResultAssetType(null);
    setVideoElapsedSeconds(0);

    try {
      const response = await fetch("/api/krobstudio/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          question: buildPrompt(),
          sessionId,
          mode: contentType,
          videoDuration: contentType === "video" ? videoDuration : undefined,
          reviewScript: approvedStoryboard ? true : undefined,
          approvedStoryboard,
          // Only one reference image is supported per generation -- the
          // product is the more important visual anchor (this is
          // fundamentally a product-content tool), falling back to the
          // character's image if the product has none.
          referenceImageUrl:
            selectedProduct?.referenceImageUrl ??
            selectedCharacter?.referenceImageUrl ??
            undefined,
        }),
      });

      const body = (await response.json()) as {
        sessionId?: string;
        asset?: { fileUrl: string } | null;
        insufficientCredits?: boolean;
        error?: string;
        message?: string;
      };

      if (body.sessionId) {
        setSessionId(body.sessionId);
      }

      if (!response.ok || body.insufficientCredits) {
        setError(
          body.message ??
            body.error ??
            (contentType === "video"
              ? "เครดิตไม่พอสำหรับสร้างวิดีโอ"
              : "เครดิตไม่พอสำหรับสร้างรูปภาพ"),
        );
        return;
      }

      if (body.asset) {
        setResultAssetUrl(body.asset.fileUrl);
        setResultAssetType(contentType);
        setPendingScript(null);
        onAssetCreated();
      } else if (contentType === "video") {
        setError("สร้างวิดีโอไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
      } else {
        setError("สร้างรูปภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
      }
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
    } finally {
      setIsGenerating(false);
    }
  }

  // Item #5 (2026-08-19): the shared confirm dialog's onConfirm -- covers
  // both trigger points (the bottom summary bar's direct generate button,
  // and the script-review panel's "ทำคลิปจากสคริปนี้" button). pendingScript
  // being set is exactly how the review flow was already distinguished
  // from the one-shot flow (see handleGenerate's own comment on
  // approvedStoryboard), so checking it here correctly routes either
  // path without needing to track which button opened the dialog.
  async function handleConfirmGenerate() {
    await handleGenerate(pendingScript ?? undefined);
    setIsGenerateConfirmOpen(false);
  }

  // Fresh plan or a revision -- both free (see the chat route's
  // script-review branch, LLM-only, no credits touched), so this can be
  // called as many times as the seller wants before ever approving.
  async function handleRequestScript(revisionNote?: string) {
    if (isPlanning) {
      return;
    }

    setIsPlanning(true);
    setError(null);

    try {
      const response = await fetch("/api/krobstudio/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          question: buildPrompt(),
          sessionId,
          mode: "video",
          videoDuration,
          reviewScript: true,
          previousStoryboard: revisionNote ? pendingScript : undefined,
          revisionFeedback: revisionNote,
        }),
      });

      const body = (await response.json()) as {
        sessionId?: string;
        answer?: string;
        insufficientCredits?: boolean;
        error?: string;
        message?: string;
      };

      if (body.sessionId) {
        setSessionId(body.sessionId);
      }

      if (!response.ok) {
        setError(body.message ?? body.error ?? "วางแผนสคริปต์ไม่สำเร็จ");
        return;
      }

      if (body.answer) {
        setPendingScript(body.answer);
        setIsRevisingScript(false);
        setRevisionDraft("");
      }
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
    } finally {
      setIsPlanning(false);
    }
  }

  function handleCancelReview() {
    setPendingScript(null);
    setIsRevisingScript(false);
    setRevisionDraft("");
  }

  function toggleStep(step: WizardStepKey) {
    setOpenStep((current) => (current === step ? null : step));
  }

  return (
    <div className="flex flex-col gap-5 lg:flex-row">
      <section className="min-w-0 flex-1 rounded-[18px] border border-[#DFE5F3] bg-white p-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {(["image", "video"] as const).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => setContentType(type)}
              className="rounded-full px-4 py-1.5 text-[12.5px] font-semibold"
              style={{
                background: type === contentType ? "#146BFF" : "#E8EDFA",
                color: type === contentType ? "#FFFFFF" : "#687292",
              }}
            >
              {type === "image" ? "รูปภาพ" : "วิดีโอ"}
            </button>
          ))}

          {/* Round 6 (Owner confirmed): video is just a toggle, not a mode
              switch that hides the steps below -- duration is the one
              genuinely video-only addition, shown inline here rather than
              as its own full accordion step. */}
          {contentType === "video" && (
            <div className="flex items-center gap-1.5 rounded-full bg-[#F3F6FF] p-0.5">
              {VIDEO_DURATION_CAPABILITIES.map((capability) => (
                <button
                  key={capability.key}
                  type="button"
                  disabled={!capability.enabled}
                  title={
                    capability.enabled
                      ? undefined
                      : `ความยาวนี้ยังอยู่ระหว่างพัฒนา ตอนนี้รองรับเฉพาะ ${describeEnabledVideoDurations()}`
                  }
                  onClick={() => setVideoDuration(capability.key)}
                  className="rounded-full px-3 py-1 text-[11.5px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                  style={{
                    background:
                      videoDuration === capability.key ? "#101936" : "transparent",
                    color:
                      videoDuration === capability.key ? "#FFFFFF" : "#687292",
                  }}
                >
                  {capability.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {contentType === "video" && (
          <div className="mb-4 rounded-[12px] border border-[#CBE0FF] bg-[#F0F6FF] px-3.5 py-2.5 text-[12.5px] text-[#284B8C]">
            สร้างวิดีโอด้วย AI ได้แล้วค่ะ — ตอนนี้รองรับความยาว{" "}
            {describeEnabledVideoDurations()}เท่านั้น ใช้เวลาประมาณ 1-2 นาที
            ความยาวอื่นอยู่ระหว่างพัฒนา
          </div>
        )}

        {/* Optional script-review loop (2026-08-16) -- off by default so
            the one-shot flow is unchanged unless the seller opts in. Free
            to toggle/iterate: only committing from a pending script (or
            generating with this off) ever spends credits, see
            handleRequestScript/handleGenerate's own comments. */}
        {contentType === "video" && (
          <label className="mb-4 flex items-center gap-2 text-[12px] font-medium text-[#101936]">
            <input
              type="checkbox"
              checked={reviewScriptEnabled}
              onChange={(event) => {
                setReviewScriptEnabled(event.target.checked);
                handleCancelReview();
              }}
              className="h-3.5 w-3.5 rounded border-[#DFE5F3]"
            />
            สร้างสคริปต์ให้ตรวจก่อน
          </label>
        )}

        {/* Step 1: เลือกคาแรกเตอร์ -- unrelated to the floating Mali chat
            assistant elsewhere in the app; this picks a studio_characters
            row. Label used to say "เลือกมะลิ" (a copy bug, item #2 of the
            2026-08-19 Studio fix pass), not a reference to Mali. */}
        <button
          type="button"
          onClick={() => toggleStep(1)}
          className="flex w-full min-h-[56px] items-center gap-3 rounded-[11px] border px-3 py-2.5 text-left transition-colors"
          style={{
            borderColor: openStep === 1 ? "#9db3ed" : "#DFE5F3",
            background: openStep === 1 ? "#F6F9FF" : "#FFFFFF",
          }}
        >
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[#E8EDFA] text-[12px] font-bold text-[#2855DA]">
            1
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] text-[#687292]">
              {STEP_LABELS[1]}
            </span>
            <span className="block truncate text-[13px] font-semibold text-[#101936]">
              {selectedCharacter?.name ?? "ไม่ใช้คาแรกเตอร์"}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 1 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 1 && (
          <div className="mb-4 mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {/* Item #3 (2026-08-19): explicit "no character" option --
                native <button>, keyboard-accessible by default (Enter/
                Space + Tab focus), same as every other card here. */}
            <button
              type="button"
              onClick={() => {
                setCharacterId(null);
                setOpenStep(2);
              }}
              className="rounded-[11px] border p-2.5 text-left"
              style={{
                borderColor: characterId === null ? "#146BFF" : "#DFE5F3",
                background: characterId === null ? "#F6F9FF" : "#FDFCF9",
              }}
            >
              <div className="mb-1.5 flex h-10 w-10 items-center justify-center rounded-full bg-[#DFE5F3] text-[13px]">
                ✕
              </div>
              <div className="truncate text-[12px] font-semibold text-[#101936]">
                ไม่ใช้คาแรกเตอร์
              </div>
            </button>

            {characters.map((character) => (
              <button
                key={character.id}
                type="button"
                onClick={() => {
                  setCharacterId(character.id);
                  setOpenStep(2);
                }}
                className="rounded-[11px] border p-2.5 text-left"
                style={{
                  borderColor:
                    characterId === character.id ? "#146BFF" : "#DFE5F3",
                  background:
                    characterId === character.id ? "#F6F9FF" : "#FDFCF9",
                }}
              >
                {character.referenceImageUrl ? (
                  <img
                    src={character.referenceImageUrl}
                    alt=""
                    className="mb-1.5 h-10 w-10 rounded-full object-cover"
                  />
                ) : (
                  <div className="mb-1.5 h-10 w-10 rounded-full bg-[#DFE5F3]" />
                )}
                <div className="truncate text-[12px] font-semibold text-[#101936]">
                  {character.name}
                </div>
              </button>
            ))}

            <button
              type="button"
              onClick={() => setAddEntityType("character")}
              className="flex flex-col items-center justify-center gap-1 rounded-[11px] border border-dashed border-[#96afea] p-2.5 text-[#3158d7]"
            >
              <span aria-hidden>＋</span>
              <span className="text-[11px] font-semibold">เพิ่มคาแรกเตอร์</span>
            </button>
          </div>
        )}

        {/* Step 2: เลือกสินค้า */}
        <button
          type="button"
          onClick={() => toggleStep(2)}
          className="mt-2 flex w-full min-h-[56px] items-center gap-3 rounded-[11px] border px-3 py-2.5 text-left transition-colors"
          style={{
            borderColor: openStep === 2 ? "#9db3ed" : "#DFE5F3",
            background: openStep === 2 ? "#F6F9FF" : "#FFFFFF",
          }}
        >
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[#E8EDFA] text-[12px] font-bold text-[#2855DA]">
            2
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] text-[#687292]">
              {STEP_LABELS[2]}
            </span>
            <span className="block truncate text-[13px] font-semibold text-[#101936]">
              {selectedProduct?.name ?? "ไม่ใช้สินค้า"}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 2 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 2 && (
          <div className="mb-4 mt-2 flex flex-col gap-2">
            {/* Item #3 (2026-08-19): explicit "no product" option. Studio
                must support general-purpose content (announcements,
                educational posts, brand imagery, stories) that isn't
                about a product at all -- generate is no longer hard-
                gated on having one selected, see the bottom summary
                bar's own comment. */}
            <button
              type="button"
              onClick={() => {
                setProductId(null);
                setOpenStep(3);
              }}
              className="flex items-center gap-2.5 rounded-[11px] border p-2.5 text-left"
              style={{
                borderColor: productId === null ? "#146BFF" : "#DFE5F3",
                background: productId === null ? "#F6F9FF" : "#FDFCF9",
              }}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#DFE5F3] text-[13px]">
                ✕
              </div>
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-[#101936]">
                ไม่ใช้สินค้า
              </span>
            </button>

            {products.map((product) => (
              <button
                key={product.id}
                type="button"
                onClick={() => {
                  setProductId(product.id);
                  setOpenStep(3);
                }}
                className="flex items-center gap-2.5 rounded-[11px] border p-2.5 text-left"
                style={{
                  borderColor:
                    productId === product.id ? "#146BFF" : "#DFE5F3",
                  background:
                    productId === product.id ? "#F6F9FF" : "#FDFCF9",
                }}
              >
                {product.referenceImageUrl ? (
                  <img
                    src={product.referenceImageUrl}
                    alt=""
                    className="h-9 w-9 shrink-0 rounded-[8px] object-cover"
                  />
                ) : (
                  <div className="h-9 w-9 shrink-0 rounded-[8px] bg-[#DFE5F3]" />
                )}
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-[#101936]">
                  {product.name}
                </span>
              </button>
            ))}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsProductCatalogOpen(true)}
                className="flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-[11px] border border-dashed border-[#96afea] text-[12px] font-semibold"
                style={{ color: "#3158d7" }}
              >
                <span aria-hidden>＋</span> เลือกจากสินค้าในระบบ
              </button>
              <button
                type="button"
                onClick={() => setAddEntityType("product")}
                className="flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-[11px] border border-dashed border-[#DFE5F3] text-[12px] font-semibold"
                style={{ color: "#687292" }}
              >
                <span aria-hidden>＋</span> เพิ่มสินค้าชั่วคราว
              </button>
            </div>
          </div>
        )}

        {/* Step 3: องค์ประกอบภาพที่ต้องการ */}
        <button
          type="button"
          onClick={() => toggleStep(3)}
          className="mt-2 flex w-full min-h-[56px] items-center gap-3 rounded-[11px] border px-3 py-2.5 text-left transition-colors"
          style={{
            borderColor: openStep === 3 ? "#9db3ed" : "#DFE5F3",
            background: openStep === 3 ? "#F6F9FF" : "#FFFFFF",
          }}
        >
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[#E8EDFA] text-[12px] font-bold text-[#2855DA]">
            3
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] text-[#687292]">
              {STEP_LABELS[3]}
            </span>
            <span className="block truncate text-[13px] font-semibold text-[#101936]">
              {selectedComposition.label}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 3 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 3 && (
          <div className="mb-4 mt-2 grid grid-cols-2 gap-2">
            {COMPOSITION_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => {
                  setComposition(option.key);
                  setOpenStep(4);
                }}
                className="rounded-[11px] border p-2.5 text-left"
                style={{
                  borderColor:
                    composition === option.key ? "#146BFF" : "#DFE5F3",
                  background:
                    composition === option.key ? "#F6F9FF" : "#FDFCF9",
                }}
              >
                <div className="text-[12px] font-semibold text-[#101936]">
                  {option.label}
                </div>
                <div className="mt-0.5 text-[10.5px] text-[#687292]">
                  {option.hint}
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Step 4: พื้นหลัง (new, Round 6 P1-4) */}
        <button
          type="button"
          onClick={() => toggleStep(4)}
          className="mt-2 flex w-full min-h-[56px] items-center gap-3 rounded-[11px] border px-3 py-2.5 text-left transition-colors"
          style={{
            borderColor: openStep === 4 ? "#9db3ed" : "#DFE5F3",
            background: openStep === 4 ? "#F6F9FF" : "#FFFFFF",
          }}
        >
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[#E8EDFA] text-[12px] font-bold text-[#2855DA]">
            4
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] text-[#687292]">
              {STEP_LABELS[4]}
            </span>
            <span className="block truncate text-[13px] font-semibold text-[#101936]">
              {selectedBackground.label}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 4 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 4 && (
          <div className="mb-4 mt-2 grid grid-cols-2 gap-2">
            {BACKGROUND_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => {
                  setBackground(option.key);
                  setOpenStep(5);
                }}
                className="rounded-[11px] border p-2.5 text-left"
                style={{
                  borderColor:
                    background === option.key ? "#146BFF" : "#DFE5F3",
                  background:
                    background === option.key ? "#F6F9FF" : "#FDFCF9",
                }}
              >
                <div className="text-[12px] font-semibold text-[#101936]">
                  {option.label}
                </div>
                <div className="mt-0.5 text-[10.5px] text-[#687292]">
                  {option.hint}
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Step 5: สไตล์ที่อยากได้ */}
        <button
          type="button"
          onClick={() => toggleStep(5)}
          className="mt-2 flex w-full min-h-[56px] items-center gap-3 rounded-[11px] border px-3 py-2.5 text-left transition-colors"
          style={{
            borderColor: openStep === 5 ? "#9db3ed" : "#DFE5F3",
            background: openStep === 5 ? "#F6F9FF" : "#FFFFFF",
          }}
        >
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[#E8EDFA] text-[12px] font-bold text-[#2855DA]">
            5
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] text-[#687292]">
              {STEP_LABELS[5]}
            </span>
            <span className="block truncate text-[13px] font-semibold text-[#101936]">
              {selectedStyle.label}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 5 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 5 && (
          <div className="mb-4 mt-2 grid grid-cols-2 gap-2">
            {STYLE_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => {
                  setStyle(option.key);
                  setOpenStep(6);
                }}
                className="rounded-[11px] border p-2.5 text-left text-[12px] font-semibold"
                style={{
                  borderColor: style === option.key ? "#146BFF" : "#DFE5F3",
                  background: style === option.key ? "#F6F9FF" : "#FDFCF9",
                  color: "#101936",
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}

        {/* Step 6: การพูดและมูดอารมณ์ (new, Round 6 P1-4) */}
        <button
          type="button"
          onClick={() => toggleStep(6)}
          className="mt-2 flex w-full min-h-[56px] items-center gap-3 rounded-[11px] border px-3 py-2.5 text-left transition-colors"
          style={{
            borderColor: openStep === 6 ? "#9db3ed" : "#DFE5F3",
            background: openStep === 6 ? "#F6F9FF" : "#FFFFFF",
          }}
        >
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[#E8EDFA] text-[12px] font-bold text-[#2855DA]">
            6
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] text-[#687292]">
              {STEP_LABELS[6]}
            </span>
            <span className="block truncate text-[13px] font-semibold text-[#101936]">
              {selectedMood.label}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 6 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 6 && (
          <div className="mb-4 mt-2 grid grid-cols-2 gap-2">
            {MOOD_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => {
                  setMood(option.key);
                  setOpenStep(7);
                }}
                className="rounded-[11px] border p-2.5 text-left text-[12px] font-semibold"
                style={{
                  borderColor: mood === option.key ? "#146BFF" : "#DFE5F3",
                  background: mood === option.key ? "#F6F9FF" : "#FDFCF9",
                  color: "#101936",
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}

        {/* Step 7: ขนาด (was "รูปแบบเนื้อหาสุดท้าย" -- Owner confirmed rename) */}
        <button
          type="button"
          onClick={() => toggleStep(7)}
          className="mt-2 flex w-full min-h-[56px] items-center gap-3 rounded-[11px] border px-3 py-2.5 text-left transition-colors"
          style={{
            borderColor: openStep === 7 ? "#9db3ed" : "#DFE5F3",
            background: openStep === 7 ? "#F6F9FF" : "#FFFFFF",
          }}
        >
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[#E8EDFA] text-[12px] font-bold text-[#2855DA]">
            7
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] text-[#687292]">
              {STEP_LABELS[7]}
            </span>
            <span className="block truncate text-[13px] font-semibold text-[#101936]">
              {format
                ? FORMAT_OPTIONS.find((f) => f.key === format)?.label
                : "ยังไม่ได้ระบุ"}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 7 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 7 && (
          <div className="mb-4 mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {FORMAT_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() =>
                  setFormat((current) =>
                    current === option.key ? null : option.key,
                  )
                }
                className="rounded-[11px] border p-2.5 text-center text-[12px] font-semibold"
                style={{
                  borderColor: format === option.key ? "#146BFF" : "#DFE5F3",
                  background: format === option.key ? "#F6F9FF" : "#FDFCF9",
                  color: "#101936",
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}

        {/* Step 8: รายละเอียดเพิ่มเติม (new, the Owner's "ช่องที่ 6" free-text
            field) */}
        <button
          type="button"
          onClick={() => toggleStep(8)}
          className="mt-2 flex w-full min-h-[56px] items-center gap-3 rounded-[11px] border px-3 py-2.5 text-left transition-colors"
          style={{
            borderColor: openStep === 8 ? "#9db3ed" : "#DFE5F3",
            background: openStep === 8 ? "#F6F9FF" : "#FFFFFF",
          }}
        >
          <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[9px] bg-[#E8EDFA] text-[12px] font-bold text-[#2855DA]">
            8
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] text-[#687292]">
              {STEP_LABELS[8]}
            </span>
            <span className="block truncate text-[13px] font-semibold text-[#101936]">
              {extraDetails.trim() || "ไม่มี (ไม่บังคับ)"}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 8 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 8 && (
          <div className="mb-4 mt-2">
            <textarea
              value={extraDetails}
              onChange={(event) => setExtraDetails(event.target.value)}
              rows={3}
              placeholder="ระบุรายละเอียดเพิ่มเติมที่ต้องการ เช่น มุมกล้อง แสง หรือองค์ประกอบพิเศษ..."
              className="w-full rounded-[11px] border border-[#DFE5F3] bg-[#FDFCF9] px-3 py-2.5 text-[12.5px] text-[#101936] outline-none placeholder:text-[#9AA5C7] focus:border-[#146BFF]"
            />
          </div>
        )}

        {addEntityType && (
          <StudioEntityModal
            title={
              addEntityType === "character"
                ? "เพิ่มคาแรกเตอร์ใหม่"
                : "เพิ่มสินค้าใหม่"
            }
            onClose={() => setAddEntityType(null)}
            onSubmit={async (input) => {
              const endpoint =
                addEntityType === "character"
                  ? "/api/app/studio/characters"
                  : "/api/app/studio/products";

              const response = await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ tenantId, ...input }),
              });

              // Select whatever the seller just explicitly created --
              // see loadCharacters/loadProducts' own comment on why this
              // is not the same thing as auto-selecting on load.
              if (addEntityType === "character") {
                const body = (await response.json()) as {
                  character?: StudioEntity;
                };
                await loadCharacters(body.character?.id);
              } else {
                const body = (await response.json()) as {
                  product?: StudioEntity;
                };
                await loadProducts(body.product?.id);
              }

              setAddEntityType(null);
            }}
          />
        )}

        {isProductCatalogOpen && (
          <StudioProductCatalogModal
            tenantId={tenantId}
            onClose={() => setIsProductCatalogOpen(false)}
            onSelect={(product) => {
              setProducts((current) => {
                const withoutExisting = current.filter(
                  (existing) => existing.id !== product.id,
                );
                return [product, ...withoutExisting];
              });
              setProductId(product.id);
              setOpenStep(3);
              setIsProductCatalogOpen(false);
            }}
          />
        )}
      </section>

      {/* Item #4 (2026-08-19): "ตัวอย่าง"/"Preview" is reserved for when
          resultAssetUrl holds an actual rendered image/video -- before
          that (including while a generation is in flight), this panel is
          "สรุปก่อนสร้าง", a structured summary of the current selections
          and cost, not a preview of anything that doesn't exist yet. */}
      <aside className="w-full shrink-0 lg:w-[300px]">
        <div className="rounded-[18px] border border-[#DFE5F3] bg-white p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <div className="mb-3 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#687292]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#e79a5e]" />
            {resultAssetUrl ? "ตัวอย่าง" : "สรุปก่อนสร้าง"}
          </div>

          {isGenerating || resultAssetUrl ? (
            <div className="mx-auto flex aspect-[4/5] w-full max-w-[210px] flex-col items-center justify-center gap-2 rounded-[16px] border border-[#DFE5F3] bg-[#F6F9FF] p-4 text-center">
              {isGenerating && contentType === "video" ? (
                // Real elapsed time, not a fake progress bar -- see
                // videoElapsedSeconds' own comment on why a percentage
                // isn't available (Veo's operation object has no such
                // field).
                <>
                  <span className="text-[26px]">🎬</span>
                  <p className="text-[11px] font-semibold text-[#101936]">
                    กำลังสร้างวิดีโอ...
                  </p>
                  <p className="text-[10px] text-[#687292]">
                    {videoElapsedSeconds} วินาที (ปกติใช้เวลา 1-2 นาที)
                  </p>
                </>
              ) : isGenerating ? (
                <>
                  <span className="text-[26px]">🎨</span>
                  <p className="text-[11px] font-semibold text-[#101936]">
                    กำลังสร้างรูปภาพ...
                  </p>
                </>
              ) : resultAssetUrl && resultAssetType === "video" ? (
                <video
                  src={resultAssetUrl}
                  controls
                  className="h-full w-full rounded-[12px] object-cover"
                />
              ) : (
                <img
                  src={resultAssetUrl!}
                  alt="ผลงานที่สร้าง"
                  className="h-full w-full rounded-[12px] object-cover"
                />
              )}
            </div>
          ) : (
            <ul className="space-y-1.5">
              {summaryFields.map((field) => (
                <li
                  key={field.label}
                  className="flex items-center justify-between gap-2 text-[11.5px]"
                >
                  <span className="text-[#687292]">{field.label}</span>
                  <span className="max-w-[55%] truncate text-right font-semibold text-[#101936]">
                    {field.value}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {error && (
            <p className="mt-3 text-[11.5px] font-semibold text-[#D03B3B]">
              {error}
            </p>
          )}
        </div>

        {/* Script-review panel (2026-08-16) -- only ever shown for video
            with the review toggle on, after a plan exists. This IS the
            call-to-action while a script is pending -- the bottom summary
            bar's own button is suppressed below so there's only ever one
            "generate" action visible at a time. */}
        {contentType === "video" && pendingScript && (
          <div className="mt-3 rounded-[15px] border border-[#DFE5F3] bg-white p-3.5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#687292]">
              สคริปต์สำหรับตรวจสอบ
            </div>
            <p className="mb-3 whitespace-pre-wrap text-[12.5px] text-[#101936]">
              {pendingScript}
            </p>

            {isRevisingScript ? (
              <div className="flex flex-col gap-2">
                <textarea
                  value={revisionDraft}
                  onChange={(event) => setRevisionDraft(event.target.value)}
                  rows={3}
                  placeholder="อยากแก้ไขอะไร เช่น เปลี่ยนบรรยากาศ เปลี่ยนมุมกล้อง..."
                  className="w-full rounded-[11px] border border-[#DFE5F3] bg-[#FDFCF9] px-3 py-2.5 text-[12.5px] text-[#101936] outline-none placeholder:text-[#9AA5C7] focus:border-[#146BFF]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRequestScript(revisionDraft)}
                    disabled={isPlanning || !revisionDraft.trim()}
                    className="flex min-h-[38px] flex-1 items-center justify-center rounded-[10px] bg-[#101936] text-[12.5px] font-semibold disabled:opacity-50"
                    style={{ color: "#F3F6FF" }}
                  >
                    {isPlanning ? "กำลังแก้ไข..." : "ส่งคำแนะนำ"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRevisingScript(false)}
                    className="flex min-h-[38px] items-center justify-center rounded-[10px] border border-[#DFE5F3] px-3 text-[12.5px] font-semibold text-[#687292]"
                  >
                    ยกเลิก
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setIsGenerateConfirmOpen(true)}
                  disabled={
                    isGenerating || hasInsufficientCredit || isCreditBalanceLoading
                  }
                  className="flex min-h-[38px] flex-1 items-center justify-center rounded-[10px] bg-[#101936] text-[12.5px] font-semibold disabled:opacity-50"
                  style={{ color: "#F3F6FF" }}
                >
                  {isGenerating
                    ? `กำลังสร้าง... (${videoElapsedSeconds}s)`
                    : "ทำคลิปจากสคริปนี้"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsRevisingScript(true)}
                  disabled={isGenerating}
                  className="flex min-h-[38px] items-center justify-center rounded-[10px] border border-[#DFE5F3] px-3 text-[12.5px] font-semibold text-[#687292] disabled:opacity-50"
                >
                  แก้ไข
                </button>
                <button
                  type="button"
                  onClick={handleCancelReview}
                  disabled={isGenerating}
                  className="flex min-h-[38px] items-center justify-center rounded-[10px] border border-[#DFE5F3] px-3 text-[12.5px] font-semibold text-[#687292] disabled:opacity-50"
                >
                  ยกเลิก
                </button>
              </div>
            )}
          </div>
        )}

        {/* Bottom summary bar -- product thumbnail, credit cost,
            remainingCredit<0 -> "เติมเครดิต" swap. Shared credit-gating
            logic for both image and video now (2026-08-15) -- video is
            only blocked when the selected duration isn't enabled yet (see
            studio-video-capabilities.ts), not unconditionally disabled.
            Suppressed entirely while a script-review panel is showing
            (above) -- only one generate action visible at a time. */}
        {!(contentType === "video" && pendingScript) && (
        <div className="mt-3 rounded-[15px] border border-[#DFE5F3] bg-white p-3.5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <div className="mb-2.5 flex items-center gap-2.5">
            {selectedProduct?.referenceImageUrl ? (
              <img
                src={selectedProduct.referenceImageUrl}
                alt=""
                className="h-9 w-9 shrink-0 rounded-[8px] object-cover"
              />
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#E8EDFA] text-[13px]">
                ✦
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-semibold text-[#101936]">
                {selectedProduct?.name ?? "ไม่ใช้สินค้า"}
              </div>
              <div className="text-[10.5px] text-[#687292]">
                เครดิต {balance === null ? "…" : balance.toLocaleString("th-TH")} · ใช้{" "}
                {creditCost}
              </div>
            </div>
          </div>

          {isCreditBalanceLoading ? (
            // Item #5 (2026-08-19): distinct from hasInsufficientCredit --
            // don't let the seller generate before we actually know their
            // real balance.
            <button
              type="button"
              disabled
              className="flex min-h-[42px] w-full cursor-not-allowed items-center justify-center rounded-[10px] border border-[#DFE5F3] text-[13px] font-semibold opacity-60"
              style={{ color: "#687292" }}
            >
              กำลังโหลดเครดิต...
            </button>
          ) : hasInsufficientCredit ? (
            <Link
              href="/app/billing"
              className="flex min-h-[42px] w-full items-center justify-center rounded-[10px] bg-[#C98500] text-[13px] font-semibold"
              style={{ color: "#101936" }}
            >
              เติมเครดิต
            </Link>
          ) : contentType === "video" &&
            !ENABLED_VIDEO_DURATIONS.includes(videoDuration) ? (
            <button
              type="button"
              disabled
              title={`ความยาวนี้ยังอยู่ระหว่างพัฒนา ตอนนี้รองรับเฉพาะ ${describeEnabledVideoDurations()}`}
              className="flex min-h-[42px] w-full cursor-not-allowed items-center justify-center rounded-[10px] border border-[#DFE5F3] text-[13px] font-semibold opacity-60"
              style={{ color: "#687292" }}
            >
              สร้างวิดีโอ (เร็วๆ นี้)
            </button>
          ) : contentType === "video" && reviewScriptEnabled ? (
            <button
              type="button"
              onClick={() => void handleRequestScript()}
              disabled={isPlanning}
              className="flex min-h-[42px] w-full items-center justify-center rounded-[10px] bg-[#101936] text-[13px] font-semibold disabled:opacity-50"
              style={{ color: "#F3F6FF" }}
            >
              {isPlanning ? "กำลังวางแผน..." : "สร้างสคริปต์ให้ตรวจ"}
            </button>
          ) : (
            // Item #3 (2026-08-19): no longer hard-gated on having a
            // product selected -- Studio must support general-purpose
            // content generation (no product, no character, or neither).
            <button
              type="button"
              onClick={() => setIsGenerateConfirmOpen(true)}
              disabled={isGenerating}
              className="flex min-h-[42px] w-full items-center justify-center rounded-[10px] bg-[#101936] text-[13px] font-semibold disabled:opacity-50"
              style={{ color: "#F3F6FF" }}
            >
              {isGenerating
                ? contentType === "video"
                  ? `กำลังสร้าง... (${videoElapsedSeconds}s)`
                  : "กำลังสร้าง..."
                : contentType === "video"
                  ? "สร้างวิดีโอ"
                  : "สร้างรูปภาพ"}
            </button>
          )}
        </div>
        )}
      </aside>

      {/* Item #5 (2026-08-19): re-shows the cost (and every other
          selection) one more time before the credit is actually spent --
          see handleConfirmGenerate's own comment. Stays open through the
          full generation (isConfirming={isGenerating}), not just a
          one-frame flash, so the confirm button's loading state is real. */}
      {isGenerateConfirmOpen && (
        <ConfirmDialog
          title="ยืนยันการสร้างผลงาน"
          description="ตรวจสอบรายละเอียดและเครดิตที่จะใช้ก่อนสร้างจริง"
          confirmLabel={
            isGenerating
              ? contentType === "video"
                ? `กำลังสร้าง... (${videoElapsedSeconds}s)`
                : "กำลังสร้าง..."
              : "ยืนยันสร้าง"
          }
          isConfirming={isGenerating}
          confirmDisabled={hasInsufficientCredit || isCreditBalanceLoading}
          onConfirm={() => void handleConfirmGenerate()}
          onCancel={() => {
            if (!isGenerating) {
              setIsGenerateConfirmOpen(false);
            }
          }}
        >
          <ul className="space-y-1.5 rounded-[12px] border border-[#DFE5F3] bg-[#F6F9FF] p-3">
            {summaryFields.map((field) => (
              <li
                key={field.label}
                className="flex items-center justify-between gap-2 text-[12px]"
              >
                <span className="text-[#687292]">{field.label}</span>
                <span className="max-w-[60%] truncate text-right font-semibold text-[#101936]">
                  {field.value}
                </span>
              </li>
            ))}
          </ul>

          {hasInsufficientCredit && (
            <p className="mt-3 text-[12px] font-semibold text-[#D03B3B]">
              เครดิตไม่พอสำหรับงานนี้ กรุณาเติมเครดิตก่อนนะคะ
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
