"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import StudioEntityModal from "@/components/studio/StudioEntityModal";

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
//     StudioChatTab.tsx used (generateAndReviewImageAsset, real credit
//     ledger) -- the wizard's structured picks (character/product/
//     composition/background/style/mood/format/extra details) are composed
//     into the "question" string that endpoint already expects, not a new
//     generation path. Image-only -- video has no generation call yet, see
//     the honest stub in the bottom summary bar.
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

const IMAGE_CREDIT_COST = 15;

// Round 6 P1-4 (confirmed via mockup): video generation itself still has
// no backend (see the honest stub in the credit-summary bar below) --
// these costs exist so the wizard's duration selector and credit display
// are real/correct once a provider is wired up, not placeholders.
type VideoDuration = "8" | "15" | "30";

const VIDEO_DURATION_OPTIONS: { key: VideoDuration; label: string }[] = [
  { key: "8", label: "8 วินาที" },
  { key: "15", label: "15 วินาที" },
  { key: "30", label: "30 วินาที" },
];

const VIDEO_CREDIT_COST: Record<VideoDuration, number> = {
  "8": 35,
  "15": 60,
  "30": 105,
};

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
  1: "เลือกมะลิ",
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
  const [addEntityType, setAddEntityType] = useState<
    "character" | "product" | null
  >(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [resultAssetUrl, setResultAssetUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadCharacters() {
    const response = await fetch(
      `/api/app/studio/characters?tenantId=${tenantId}`,
      { cache: "no-store" },
    );

    if (response.ok) {
      const body = (await response.json()) as { characters: StudioEntity[] };
      setCharacters(body.characters);

      if (characterId === null && body.characters[0]) {
        setCharacterId(body.characters[0].id);
      }
    }
  }

  async function loadProducts() {
    const response = await fetch(
      `/api/app/studio/products?tenantId=${tenantId}`,
      { cache: "no-store" },
    );

    if (response.ok) {
      const body = (await response.json()) as { products: StudioEntity[] };
      setProducts(body.products);

      if (productId === null && body.products[0]) {
        setProductId(body.products[0].id);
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
          setCharacterId(body.characters[0]?.id ?? null);
        }
      }

      if (productsResponse.ok) {
        const body = (await productsResponse.json()) as {
          products: StudioEntity[];
        };

        if (!isCancelled) {
          setProducts(body.products);
          setProductId(body.products[0]?.id ?? null);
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
    contentType === "image" ? IMAGE_CREDIT_COST : VIDEO_CREDIT_COST[videoDuration];
  const remainingCredit = balance === null ? null : balance - creditCost;
  const hasInsufficientCredit =
    remainingCredit !== null && remainingCredit < 0;

  // Structured wizard picks -> one natural-language prompt for the
  // existing /api/krobstudio/chat endpoint, which only ever accepted a
  // freeform "question" string -- this is the same generation path
  // StudioChatTab.tsx used, not a new one. Image-only (video has no
  // generation call to feed this into yet).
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

  async function handleGenerate() {
    if (isGenerating || hasInsufficientCredit) {
      return;
    }

    setIsGenerating(true);
    setError(null);
    setResultAssetUrl(null);

    try {
      const response = await fetch("/api/krobstudio/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          question: buildPrompt(),
          sessionId,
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
          body.message ?? body.error ?? "เครดิตไม่พอสำหรับสร้างรูปภาพ",
        );
        return;
      }

      if (body.asset) {
        setResultAssetUrl(body.asset.fileUrl);
        onAssetCreated();
      } else {
        setError("สร้างรูปภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
      }
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
    } finally {
      setIsGenerating(false);
    }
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
              {VIDEO_DURATION_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setVideoDuration(option.key)}
                  className="rounded-full px-3 py-1 text-[11.5px] font-semibold"
                  style={{
                    background:
                      videoDuration === option.key ? "#101936" : "transparent",
                    color: videoDuration === option.key ? "#FFFFFF" : "#687292",
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {contentType === "video" && (
          <div className="mb-4 rounded-[12px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12.5px] text-amber-800">
            ระบบสร้างวิดีโอด้วย AI ยังอยู่ระหว่างพัฒนา — ตั้งค่าและดูตัวอย่างการคำนวณเครดิตได้ตามปกติ
            แต่ยังกดสร้างวิดีโอจริงไม่ได้จนกว่าระบบจะพร้อมใช้งาน
          </div>
        )}

        {/* Step 1: เลือกมะลิ (character) */}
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
              {selectedCharacter?.name ?? "ยังไม่ได้เลือก"}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 1 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 1 && (
          <div className="mb-4 mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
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
              {selectedProduct?.name ?? "ยังไม่ได้เลือก"}
            </span>
          </span>
          <span aria-hidden className="text-[#5270c8]">
            {openStep === 2 ? "⌃" : "⌄"}
          </span>
        </button>

        {openStep === 2 && (
          <div className="mb-4 mt-2 flex flex-col gap-2">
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

            <button
              type="button"
              onClick={() => setAddEntityType("product")}
              className="flex min-h-[42px] items-center justify-center gap-2 rounded-[11px] border border-dashed border-[#96afea] text-[12px] font-semibold text-[#3158d7]"
            >
              <span aria-hidden>＋</span> เลือกจากสินค้าในระบบ หรือเพิ่มสินค้าชั่วคราว
            </button>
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

              await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ tenantId, ...input }),
              });

              if (addEntityType === "character") {
                await loadCharacters();
              } else {
                await loadProducts();
              }

              setAddEntityType(null);
            }}
          />
        )}
      </section>

      {/* Live preview -- a text/graphic summary of the current selections,
          not a per-keystroke rendered image (that would mean calling the
          paid generation API on every change). Once a real generation
          succeeds, the actual generated image replaces this placeholder --
          that part is real, not mocked. */}
      <aside className="w-full shrink-0 lg:w-[300px]">
        <div className="rounded-[18px] border border-[#DFE5F3] bg-white p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <div className="mb-3 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#687292]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#e79a5e]" />
            ตัวอย่าง
          </div>

          <div className="mx-auto flex aspect-[4/5] w-full max-w-[210px] flex-col items-center justify-center gap-2 rounded-[16px] border border-[#DFE5F3] bg-[#F6F9FF] p-4 text-center">
            {resultAssetUrl ? (
              <img
                src={resultAssetUrl}
                alt="ผลงานที่สร้าง"
                className="h-full w-full rounded-[12px] object-cover"
              />
            ) : (
              <>
                <span className="text-[26px]">
                  {selectedCharacter ? "🙂" : "✦"}
                </span>
                <p className="text-[11px] font-semibold text-[#101936]">
                  {selectedProduct?.name ?? "ยังไม่ได้เลือกสินค้า"}
                </p>
                <p className="text-[10px] text-[#687292]">
                  {selectedComposition.label} · {selectedStyle.label}
                </p>
              </>
            )}
          </div>

          {error && (
            <p className="mt-3 text-[11.5px] font-semibold text-[#D03B3B]">
              {error}
            </p>
          )}
        </div>

        {/* Bottom summary bar -- product thumbnail, credit cost,
            remainingCredit<0 -> "เติมเครดิต" swap. Reuses the exact
            credit-gating logic from the previous chat-based UI, unchanged
            for the image path. Video shows its real cost (Owner decided:
            build the full duration/credit UI now) but the button itself is
            an honest disabled stub -- same convention as
            StudioAutoEditTab.tsx and the earlier full-panel stub this
            replaced -- since no video-generation API exists yet (see the
            earlier Kie.ai/Runway/Veo/Luma/Pika research pass). */}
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
                {selectedProduct?.name ?? "ยังไม่ได้เลือกสินค้า"}
              </div>
              <div className="text-[10.5px] text-[#687292]">
                เครดิต {balance === null ? "…" : balance.toLocaleString("th-TH")} · ใช้{" "}
                {creditCost}
              </div>
            </div>
          </div>

          {contentType === "video" ? (
            <button
              type="button"
              disabled
              title="ระบบสร้างวิดีโอกำลังอยู่ระหว่างพัฒนา"
              className="flex min-h-[42px] w-full cursor-not-allowed items-center justify-center rounded-[10px] border border-[#DFE5F3] text-[13px] font-semibold opacity-60"
              style={{ color: "#687292" }}
            >
              สร้างวิดีโอ (เร็วๆ นี้)
            </button>
          ) : hasInsufficientCredit ? (
            <Link
              href="/app/billing"
              className="flex min-h-[42px] w-full items-center justify-center rounded-[10px] bg-[#C98500] text-[13px] font-semibold"
              style={{ color: "#101936" }}
            >
              เติมเครดิต
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={isGenerating || !selectedProduct}
              className="flex min-h-[42px] w-full items-center justify-center rounded-[10px] bg-[#101936] text-[13px] font-semibold disabled:opacity-50"
              style={{ color: "#F3F6FF" }}
            >
              {isGenerating ? "กำลังสร้าง..." : "สร้างรูปภาพ"}
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
