"use client";

import { useEffect, useState } from "react";

import Skeleton from "@/components/ui/Skeleton";

type StudioAsset = {
  id: number;
  type: "image" | "video";
  fileUrl: string;
  source: "chat" | "upload";
  promptUsed: string | null;
  createdAt: string;
  // Item #1 (2026-08-19): same fields StudioPostTab.tsx's picker already
  // reads from this identical endpoint -- both badge, neither hides,
  // since reusing an already-posted/scheduled asset is legitimate.
  posted: boolean;
  scheduled: boolean;
};

type LibraryFilter = "all" | "image" | "video";

const FILTERS: { key: LibraryFilter; label: string }[] = [
  { key: "all", label: "ทั้งหมด" },
  { key: "image", label: "รูปภาพ" },
  { key: "video", label: "วิดีโอ" },
];

export default function StudioLibraryTab({
  tenantId,
  refreshKey,
}: {
  tenantId: number;
  refreshKey: number;
}) {
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setIsLoading(true);
      setLoadError(false);

      try {
        const typeParam = filter === "all" ? "" : `&type=${filter}`;

        const response = await fetch(
          `/api/app/studio/assets?tenantId=${tenantId}${typeParam}`,
          { cache: "no-store" },
        );

        if (isCancelled) {
          return;
        }

        if (!response.ok) {
          setLoadError(true);
          return;
        }

        const body = (await response.json()) as { assets: StudioAsset[] };

        if (!isCancelled) {
          setAssets(body.assets);
        }
      } catch {
        if (!isCancelled) {
          setLoadError(true);
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [tenantId, filter, refreshKey, reloadKey]);

  return (
    <div className="rounded-[18px] border border-[#DFE5F3] bg-white shadow-[0_10px_30px_rgba(16,25,54,0.04)] p-4">
      <div className="mb-4 flex gap-1.5">
        {FILTERS.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setFilter(option.key)}
            className={[
              "rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold",
              filter === option.key
                ? "bg-[#146BFF] text-white"
                : "border border-[#DFE5F3] text-[#687292]",
            ].join(" ")}
          >
            {option.label}
          </button>
        ))}
      </div>

      {isLoading && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="aspect-square w-full rounded-[16px]" />
          ))}
        </div>
      )}

      {!isLoading && loadError && (
        <div className="flex flex-col items-center gap-2 py-6 text-center text-[13px] text-[#687292]">
          <p>โหลดผลงานไม่สำเร็จ ลองใหม่อีกครั้ง</p>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="rounded-lg border border-[#DFE5F3] px-3 py-1.5 font-semibold text-[#146BFF]"
          >
            ลองอีกครั้ง
          </button>
        </div>
      )}

      {!isLoading && !loadError && assets.length === 0 && (
        <p className="text-[13px] text-[#687292]">
          ยังไม่มีผลงานประเภทนี้ในคลัง
        </p>
      )}

      {!isLoading && !loadError && assets.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {assets.map((asset) => (
            <div
              key={asset.id}
              className="relative overflow-hidden rounded-[16px] border border-[#DFE5F3] bg-[#F3F6FF]"
            >
              {asset.type === "image" ? (
                <img
                  src={asset.fileUrl}
                  alt={asset.promptUsed ?? "ผลงานจาก Studio"}
                  className="aspect-square w-full object-cover"
                />
              ) : (
                // studio_assets.file_url is NOT NULL and the only insert
                // path for type='video' now goes through
                // veo-video-creator.ts's real generation (2026-08-15) --
                // every video row here is a real playable file, never the
                // old text-only storyboard plan (that path never inserted
                // a row at all, see the chat route's video branch).
                <video
                  src={asset.fileUrl}
                  controls
                  className="aspect-square w-full object-cover"
                />
              )}

              {/* Item #1 (2026-08-19): badged, not hidden or filtered out
                  -- reusing an already-posted/scheduled asset elsewhere is
                  legitimate. Both can apply independently. */}
              <span className="pointer-events-none absolute bottom-1 left-1 flex gap-1">
                {asset.posted && (
                  <span className="rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    โพสแล้ว
                  </span>
                )}
                {asset.scheduled && (
                  <span className="rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    ตั้งเวลาแล้ว
                  </span>
                )}
              </span>

              {asset.promptUsed && (
                <p className="truncate px-2 py-1.5 text-[11px] text-[#687292]">
                  {asset.promptUsed}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
