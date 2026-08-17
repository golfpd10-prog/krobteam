"use client";

import { useEffect, useState } from "react";

// See StudioEntityModal.tsx's palette note for the full scoped-palette
// convention this file follows (inline color on <button> elements only --
// globals.css's unlayered `button { color: inherit }` beats any Tailwind
// text-* class on a button regardless of specificity).

type StudioCharacter = {
  id: number;
  name: string;
  description: string | null;
  referenceImageUrl: string | null;
  characterSheetUrl: string | null;
};

type StoryboardBeat = {
  startTime: string;
  endTime: string;
  action: string;
  audioDirection: string;
};

type Storyboard = {
  moodNote: string;
  beats: StoryboardBeat[];
  narrationTextThai: string;
};

// Mirrors MAX_STORY_CHARACTERS in src/lib/story-creator.ts -- kept as a
// duplicated literal rather than a shared import since this is a client
// component bundle and that's a server-only module (same split already
// used for IMAGE_GENERATION_CREDIT_COST/IMAGE_CREDIT_COST elsewhere in
// Studio). Only 1-2 characters have been tested for real against the
// live Kling API -- raise this only after a verified 3-character test.
const MAX_STORY_CHARACTERS = 2;
// 80 credits/generation, matches the story route's own
// STORY_GENERATION_CREDIT_COST -- see this feature's cost-estimate plan,
// 2026-08-17 (Kling list price ~$1.27/generation, ~1.9x markup).
const STORY_GENERATION_CREDIT_COST = 80;
const CHARACTER_SHEET_CREDIT_COST = 18;

export default function StudioStoryTab({
  tenantId,
  onAssetCreated,
  balance,
}: {
  tenantId: number;
  onAssetCreated: () => void;
  balance: number | null;
}) {
  const [characters, setCharacters] = useState<StudioCharacter[]>([]);
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<number[]>(
    [],
  );
  const [isAddingCharacter, setIsAddingCharacter] = useState(false);
  const [newCharacterName, setNewCharacterName] = useState("");
  const [newCharacterDescription, setNewCharacterDescription] = useState("");
  const [isCreatingCharacter, setIsCreatingCharacter] = useState(false);
  const [generatingSheetForId, setGeneratingSheetForId] = useState<
    number | null
  >(null);

  const [storyPrompt, setStoryPrompt] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);

  const [pendingStoryboard, setPendingStoryboard] =
    useState<Storyboard | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isRevisingScript, setIsRevisingScript] = useState(false);
  const [revisionDraft, setRevisionDraft] = useState("");

  const [isGenerating, setIsGenerating] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [resultAssetUrl, setResultAssetUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadCharacters() {
    const response = await fetch(
      `/api/app/studio/characters?tenantId=${tenantId}`,
      { cache: "no-store" },
    );

    if (response.ok) {
      const body = (await response.json()) as { characters: StudioCharacter[] };
      setCharacters(body.characters);
    }
  }

  useEffect(() => {
    void loadCharacters();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  // Real elapsed time, not a fake progress bar -- Kling's own status
  // endpoint only ever reports submitted/processing/succeed/failed, no
  // percentage. Generation observed at 2-3.5 min in testing (longer than
  // Veo), plus narration + mux on top -- this is the only honest signal
  // available client-side.
  useEffect(() => {
    if (!isGenerating) {
      return;
    }

    const interval = setInterval(() => {
      setElapsedSeconds((seconds) => seconds + 1);
    }, 1000);

    return () => clearInterval(interval);
  }, [isGenerating]);

  function toggleCharacter(id: number) {
    setSelectedCharacterIds((current) => {
      if (current.includes(id)) {
        return current.filter((existing) => existing !== id);
      }

      if (current.length >= MAX_STORY_CHARACTERS) {
        return current;
      }

      return [...current, id];
    });
  }

  async function handleCreateCharacter() {
    const name = newCharacterName.trim();
    const description = newCharacterDescription.trim();

    if (!name || !description || isCreatingCharacter) {
      return;
    }

    setIsCreatingCharacter(true);
    setError(null);

    try {
      const response = await fetch("/api/app/studio/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          name,
          description,
          generateSheet: true,
        }),
      });

      const body = (await response.json()) as {
        character?: StudioCharacter;
        message?: string;
        error?: string;
      };

      if (!response.ok || !body.character) {
        setError(body.message ?? body.error ?? "สร้างตัวละครไม่สำเร็จ");
        return;
      }

      setCharacters((current) => [body.character as StudioCharacter, ...current]);
      setNewCharacterName("");
      setNewCharacterDescription("");
      setIsAddingCharacter(false);
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
    } finally {
      setIsCreatingCharacter(false);
    }
  }

  // For characters created before Story mode existed (single-portrait
  // reference_image_url only, no character_sheet_url yet) -- generates
  // the sheet after the fact so they become usable here without forcing
  // the seller to recreate them from scratch.
  async function handleGenerateSheetForExisting(character: StudioCharacter) {
    if (generatingSheetForId !== null) {
      return;
    }

    setGeneratingSheetForId(character.id);
    setError(null);

    try {
      const response = await fetch(
        `/api/app/studio/characters/${character.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            description: character.description ?? character.name,
            generateSheet: true,
          }),
        },
      );

      const body = (await response.json()) as {
        character?: StudioCharacter;
        message?: string;
        error?: string;
      };

      if (!response.ok || !body.character) {
        setError(body.message ?? body.error ?? "สร้างชีทตัวละครไม่สำเร็จ");
        return;
      }

      setCharacters((current) =>
        current.map((existing) =>
          existing.id === character.id ? (body.character as StudioCharacter) : existing,
        ),
      );
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
    } finally {
      setGeneratingSheetForId(null);
    }
  }

  const selectedCharacters = selectedCharacterIds
    .map((id) => characters.find((character) => character.id === id))
    .filter((character): character is StudioCharacter => Boolean(character));

  const allSelectedHaveSheets =
    selectedCharacters.length > 0 &&
    selectedCharacters.every((character) => character.characterSheetUrl);

  const remainingCredit =
    balance === null ? null : balance - STORY_GENERATION_CREDIT_COST;
  const hasInsufficientCredit = remainingCredit !== null && remainingCredit < 0;

  async function handleRequestScript(revisionNote?: string) {
    if (isPlanning || !storyPrompt.trim() || !allSelectedHaveSheets) {
      return;
    }

    setIsPlanning(true);
    setError(null);

    try {
      const response = await fetch("/api/krobstudio/story", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          sessionId,
          storyPrompt: storyPrompt.trim(),
          characterIds: selectedCharacterIds,
          reviewScript: true,
          previousStoryboard: revisionNote ? pendingStoryboard : undefined,
          revisionFeedback: revisionNote,
        }),
      });

      const body = (await response.json()) as {
        sessionId?: string;
        storyboard?: Storyboard | null;
        message?: string;
        error?: string;
      };

      if (body.sessionId) {
        setSessionId(body.sessionId);
      }

      if (!response.ok || !body.storyboard) {
        setError(body.message ?? body.error ?? "วางแผนสคริปต์ไม่สำเร็จ");
        return;
      }

      setPendingStoryboard(body.storyboard);
      setIsRevisingScript(false);
      setRevisionDraft("");
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
    } finally {
      setIsPlanning(false);
    }
  }

  function handleCancelReview() {
    setPendingStoryboard(null);
    setIsRevisingScript(false);
    setRevisionDraft("");
  }

  async function handleGenerate() {
    if (isGenerating || hasInsufficientCredit || !pendingStoryboard) {
      return;
    }

    setIsGenerating(true);
    setError(null);
    setResultAssetUrl(null);
    setElapsedSeconds(0);

    try {
      const response = await fetch("/api/krobstudio/story", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          sessionId,
          storyPrompt: storyPrompt.trim(),
          characterIds: selectedCharacterIds,
          reviewScript: true,
          approvedStoryboard: pendingStoryboard,
        }),
      });

      const body = (await response.json()) as {
        sessionId?: string;
        asset?: { fileUrl: string } | null;
        insufficientCredits?: boolean;
        message?: string;
        error?: string;
      };

      if (body.sessionId) {
        setSessionId(body.sessionId);
      }

      if (!response.ok || body.insufficientCredits || !body.asset) {
        setError(
          body.message ?? body.error ?? "เครดิตไม่พอสำหรับสร้างวิดีโอเรื่องราว",
        );
        return;
      }

      setResultAssetUrl(body.asset.fileUrl);
      setPendingStoryboard(null);
      onAssetCreated();
    } catch {
      setError("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้งค่ะ");
    } finally {
      setIsGenerating(false);
    }
  }

  return (
    <div className="flex flex-col gap-5 lg:flex-row">
      <section className="min-w-0 flex-1 rounded-[18px] border border-[#DFE5F3] bg-white p-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
        <div className="mb-4 rounded-[12px] border border-[#CBE0FF] bg-[#F0F6FF] px-3.5 py-2.5 text-[12.5px] text-[#284B8C]">
          สร้างวิดีโอเรื่องราวหลายตัวละคร (สูงสุด {MAX_STORY_CHARACTERS} ตัว) — ใช้เวลาประมาณ 3-5
          นาที ใช้ {STORY_GENERATION_CREDIT_COST} เครดิตต่อคลิป
        </div>

        {/* Step 1: character picker */}
        <div className="mb-2 text-[12px] font-semibold text-[#101936]">
          เลือกตัวละคร ({selectedCharacterIds.length}/{MAX_STORY_CHARACTERS})
        </div>
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {characters.map((character) => {
            const isSelected = selectedCharacterIds.includes(character.id);
            const hasSheet = Boolean(character.characterSheetUrl);
            const thumbnail = character.characterSheetUrl ?? character.referenceImageUrl;

            return (
              <div
                key={character.id}
                className="rounded-[11px] border p-2"
                style={{
                  borderColor: isSelected ? "#146BFF" : "#DFE5F3",
                  background: isSelected ? "#F6F9FF" : "#FDFCF9",
                }}
              >
                <button
                  type="button"
                  onClick={() => hasSheet && toggleCharacter(character.id)}
                  disabled={!hasSheet}
                  className="flex w-full flex-col items-center gap-1 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {thumbnail ? (
                    <img
                      src={thumbnail}
                      alt=""
                      className="h-14 w-full rounded-[8px] object-cover"
                    />
                  ) : (
                    <div className="h-14 w-full rounded-[8px] bg-[#DFE5F3]" />
                  )}
                  <span className="truncate text-[11px] font-semibold text-[#101936]">
                    {character.name}
                  </span>
                </button>

                {!hasSheet && (
                  <button
                    type="button"
                    onClick={() => void handleGenerateSheetForExisting(character)}
                    disabled={generatingSheetForId !== null}
                    className="mt-1 w-full rounded-[8px] border border-dashed border-[#96afea] py-1 text-[10px] font-semibold text-[#3158d7] disabled:opacity-50"
                  >
                    {generatingSheetForId === character.id
                      ? "กำลังสร้าง..."
                      : `สร้างชีท (${CHARACTER_SHEET_CREDIT_COST} เครดิต)`}
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => setIsAddingCharacter(true)}
            className="flex h-full min-h-[72px] flex-col items-center justify-center gap-1 rounded-[11px] border border-dashed border-[#96afea] p-2 text-[#3158d7]"
          >
            <span aria-hidden>＋</span>
            <span className="text-[11px] font-semibold">เพิ่มตัวละครใหม่</span>
          </button>
        </div>

        {isAddingCharacter && (
          <div className="mb-4 rounded-[12px] border border-[#DFE5F3] bg-[#FDFCF9] p-3.5">
            <label className="mb-1 block text-[12px] font-semibold text-[#101936]">
              ชื่อตัวละคร
            </label>
            <input
              type="text"
              value={newCharacterName}
              onChange={(event) => setNewCharacterName(event.target.value)}
              className="mb-3 w-full rounded-[10px] border border-[#DFE5F3] bg-white px-3 py-2 text-[13px] text-[#101936] outline-none focus:border-[#146BFF]"
            />
            <label className="mb-1 block text-[12px] font-semibold text-[#101936]">
              ลักษณะ/บุคลิก (ยิ่งละเอียดยิ่งดี เช่น สายพันธุ์ สี ขนาด บุคลิก)
            </label>
            <textarea
              value={newCharacterDescription}
              onChange={(event) => setNewCharacterDescription(event.target.value)}
              rows={3}
              className="mb-3 w-full rounded-[10px] border border-[#DFE5F3] bg-white px-3 py-2 text-[12.5px] text-[#101936] outline-none focus:border-[#146BFF]"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleCreateCharacter()}
                disabled={
                  !newCharacterName.trim() ||
                  !newCharacterDescription.trim() ||
                  isCreatingCharacter
                }
                className="flex min-h-[38px] flex-1 items-center justify-center rounded-[10px] bg-[#101936] text-[12.5px] font-semibold disabled:opacity-50"
                style={{ color: "#F3F6FF" }}
              >
                {isCreatingCharacter
                  ? "กำลังสร้างชีทตัวละคร..."
                  : `สร้างชีทตัวละคร (${CHARACTER_SHEET_CREDIT_COST} เครดิต)`}
              </button>
              <button
                type="button"
                onClick={() => setIsAddingCharacter(false)}
                className="flex min-h-[38px] items-center justify-center rounded-[10px] border border-[#DFE5F3] px-3 text-[12.5px] font-semibold text-[#687292]"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        )}

        {/* Step 2: story prompt */}
        <div className="mb-2 text-[12px] font-semibold text-[#101936]">
          เรื่องราว
        </div>
        <textarea
          value={storyPrompt}
          onChange={(event) => setStoryPrompt(event.target.value)}
          rows={3}
          placeholder="เช่น กระต่ายท้าเต่าวิ่งแข่ง กระต่ายชะล่าใจหยุดพัก เต่าไม่หยุดเดินจนชนะ..."
          className="mb-4 w-full rounded-[11px] border border-[#DFE5F3] bg-[#FDFCF9] px-3 py-2.5 text-[12.5px] text-[#101936] outline-none placeholder:text-[#9AA5C7] focus:border-[#146BFF]"
        />

        {/* Step 3: script review */}
        {pendingStoryboard && (
          <div className="mb-4 rounded-[12px] border border-[#DFE5F3] bg-[#FDFCF9] p-3.5">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#687292]">
              สคริปต์สำหรับตรวจสอบ — {pendingStoryboard.moodNote}
            </div>
            <ol className="mb-3 flex flex-col gap-1.5">
              {pendingStoryboard.beats.map((beat, index) => (
                <li key={index} className="text-[12px] text-[#101936]">
                  <span className="font-mono text-[11px] text-[#687292]">
                    {beat.startTime}-{beat.endTime}
                  </span>{" "}
                  {beat.action}
                  <span className="text-[#687292]"> ({beat.audioDirection})</span>
                </li>
              ))}
            </ol>
            <div className="mb-3 text-[12px] text-[#101936]">
              <span className="font-semibold">บทพากย์: </span>
              {pendingStoryboard.narrationTextThai}
            </div>

            {isRevisingScript ? (
              <div className="flex flex-col gap-2">
                <textarea
                  value={revisionDraft}
                  onChange={(event) => setRevisionDraft(event.target.value)}
                  rows={2}
                  placeholder="อยากแก้ไขอะไร..."
                  className="w-full rounded-[10px] border border-[#DFE5F3] bg-white px-3 py-2 text-[12.5px] text-[#101936] outline-none placeholder:text-[#9AA5C7] focus:border-[#146BFF]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRequestScript(revisionDraft)}
                    disabled={isPlanning || !revisionDraft.trim()}
                    className="flex min-h-[36px] flex-1 items-center justify-center rounded-[10px] bg-[#101936] text-[12px] font-semibold disabled:opacity-50"
                    style={{ color: "#F3F6FF" }}
                  >
                    {isPlanning ? "กำลังแก้ไข..." : "ส่งคำแนะนำ"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRevisingScript(false)}
                    className="flex min-h-[36px] items-center justify-center rounded-[10px] border border-[#DFE5F3] px-3 text-[12px] font-semibold text-[#687292]"
                  >
                    ยกเลิก
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleGenerate()}
                  disabled={isGenerating || hasInsufficientCredit}
                  className="flex min-h-[38px] flex-1 items-center justify-center rounded-[10px] bg-[#101936] text-[12.5px] font-semibold disabled:opacity-50"
                  style={{ color: "#F3F6FF" }}
                >
                  {isGenerating ? `กำลังสร้าง... (${elapsedSeconds}s)` : "ทำคลิปจากสคริปนี้"}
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

        {!pendingStoryboard && (
          <button
            type="button"
            onClick={() => void handleRequestScript()}
            disabled={isPlanning || !storyPrompt.trim() || !allSelectedHaveSheets}
            className="flex min-h-[42px] w-full items-center justify-center rounded-[10px] bg-[#101936] text-[13px] font-semibold disabled:opacity-50"
            style={{ color: "#F3F6FF" }}
          >
            {isPlanning ? "กำลังวางแผน..." : "สร้างสคริปต์ให้ตรวจ"}
          </button>
        )}

        {!allSelectedHaveSheets && selectedCharacterIds.length > 0 && (
          <p className="mt-2 text-[11.5px] text-[#687292]">
            ต้องเลือกตัวละครที่มีชีทแล้วเท่านั้น
          </p>
        )}

        {error && (
          <p className="mt-3 text-[11.5px] font-semibold text-[#D03B3B]">
            {error}
          </p>
        )}
      </section>

      <aside className="w-full shrink-0 lg:w-[300px]">
        <div className="rounded-[18px] border border-[#DFE5F3] bg-white p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <div className="mb-3 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#687292]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#e79a5e]" />
            ตัวอย่าง
          </div>

          <div className="mx-auto flex aspect-[4/5] w-full max-w-[210px] flex-col items-center justify-center gap-2 rounded-[16px] border border-[#DFE5F3] bg-[#F6F9FF] p-4 text-center">
            {isGenerating ? (
              <>
                <span className="text-[26px]">🎬</span>
                <p className="text-[11px] font-semibold text-[#101936]">
                  กำลังสร้างวิดีโอเรื่องราว...
                </p>
                <p className="text-[10px] text-[#687292]">
                  {elapsedSeconds} วินาที (ปกติใช้เวลา 3-5 นาที)
                </p>
              </>
            ) : resultAssetUrl ? (
              <video
                src={resultAssetUrl}
                controls
                className="h-full w-full rounded-[12px] object-cover"
              />
            ) : (
              <>
                <span className="text-[26px]">✦</span>
                <p className="text-[11px] font-semibold text-[#101936]">
                  {selectedCharacters.map((character) => character.name).join(" + ") ||
                    "ยังไม่ได้เลือกตัวละคร"}
                </p>
              </>
            )}
          </div>
        </div>

        <div className="mt-3 rounded-[15px] border border-[#DFE5F3] bg-white p-3.5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
          <div className="text-[10.5px] text-[#687292]">
            เครดิต {balance === null ? "…" : balance.toLocaleString("th-TH")} · ใช้{" "}
            {STORY_GENERATION_CREDIT_COST}
          </div>
        </div>
      </aside>
    </div>
  );
}
