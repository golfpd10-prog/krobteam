"use client";

import { useEffect, useState } from "react";

type StudioAsset = {
  id: number;
  type: "image" | "video";
  fileUrl: string;
  source: "chat" | "upload";
  promptUsed: string | null;
  createdAt: string;
};

type LibraryFilter = "image" | "video";

export default function StudioLibraryTab({
  tenantId,
  refreshKey,
}: {
  tenantId: number;
  refreshKey: number;
}) {
  const [filter, setFilter] = useState<LibraryFilter>("image");
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setIsLoading(true);

      try {
        const response = await fetch(
          `/api/app/studio/assets?tenantId=${tenantId}&type=${filter}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as { assets: StudioAsset[] };

        if (!isCancelled) {
          setAssets(body.assets);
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
  }, [tenantId, filter, refreshKey]);

  return (
    <div className="rounded-[14px] border border-owner-border bg-owner-surface p-4">
      <div className="mb-4 flex gap-1.5">
        {(["image", "video"] as const).map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => setFilter(type)}
            className={[
              "rounded-[8px] px-3.5 py-1.5 text-[12.5px] font-semibold",
              filter === type
                ? "bg-owner-brand text-white"
                : "border border-owner-border text-owner-ink-2",
            ].join(" ")}
          >
            {type === "image" ? "รูป" : "วิดีโอ"}
          </button>
        ))}
      </div>

      {isLoading && (
        <p className="text-[13px] text-owner-ink-2">กำลังโหลด...</p>
      )}

      {!isLoading && assets.length === 0 && (
        <p className="text-[13px] text-owner-ink-2">
          ยังไม่มีผลงานประเภทนี้ในคลัง
        </p>
      )}

      {!isLoading && assets.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {assets.map((asset) => (
            <div
              key={asset.id}
              className="overflow-hidden rounded-[10px] border border-owner-border bg-owner-plane"
            >
              {asset.type === "image" ? (
                <img
                  src={asset.fileUrl}
                  alt={asset.promptUsed ?? "ผลงานจาก KrobStudio"}
                  className="aspect-square w-full object-cover"
                />
              ) : (
                <div className="flex aspect-square w-full items-center justify-center px-2 text-center text-[11px] text-owner-ink-2">
                  แผนงาน (storyboard) — ยังไม่ใช่ไฟล์วิดีโอจริง
                </div>
              )}

              {asset.promptUsed && (
                <p className="truncate px-2 py-1.5 text-[11px] text-owner-ink-2">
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
