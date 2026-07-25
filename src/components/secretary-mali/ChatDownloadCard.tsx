"use client";

import { useEffect, useState } from "react";

import DownloadContentButton from "@/components/marketing/DownloadContentButton";
import MediaImagePreview from "@/components/marketing/MediaImagePreview";
import type { ContentWriterOutput } from "@/lib/content-writer";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import type { VideoCreatorOutput } from "@/lib/video-creator";

type ChatDownloadCardProps = {
  taskId: number;
  taskTitle: string;
  // Owner-facing chat (see SecretaryMaliChat) -- passed through to
  // DownloadContentButton. The API response itself is already redacted
  // server-side for Owner sessions regardless of this prop.
  hideTechnicalDetails?: boolean;
};

type TaskContentResponse = {
  // null for Owner sessions (the API route omits it) -- Admin still gets
  // the real Marketing Workflow ID.
  workflowId: number | null;
  contentWriter: { employeeName: string; output: ContentWriterOutput } | null;
  imageCreator: { employeeName: string; output: ImageCreatorOutput } | null;
  videoCreator: { employeeName: string; output: VideoCreatorOutput } | null;
  publishTarget: string | null;
};

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; content: TaskContentResponse };

export default function ChatDownloadCard({
  taskId,
  taskTitle,
  hideTechnicalDetails,
}: ChatDownloadCardProps) {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      try {
        const response = await fetch(`/api/tasks/${taskId}/content`, {
          cache: "no-store",
        });

        if (isCancelled) {
          return;
        }

        if (!response.ok) {
          setState({ status: "error" });
          return;
        }

        const content = (await response.json()) as TaskContentResponse;

        if (!isCancelled) {
          setState({ status: "ready", content });
        }
      } catch {
        if (!isCancelled) {
          setState({ status: "error" });
        }
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [taskId]);

  if (state.status === "loading") {
    return (
      <p className="mt-3 text-xs font-semibold text-slate-500">
        กำลังเตรียมไฟล์...
      </p>
    );
  }

  if (state.status === "error") {
    return (
      <p className="mt-3 text-xs font-semibold text-red-700">
        ไม่สามารถโหลดไฟล์ได้ ลองดูที่หน้ารายละเอียดงานแทนได้ค่ะ
      </p>
    );
  }

  const imageAssets =
    state.content.imageCreator?.output.assets.filter(
      (asset) => asset.imageUrl,
    ) ?? [];

  return (
    <div className="mt-3">
      {imageAssets.length > 0 ? (
        // The Owner previously had to leave the chat entirely (go to
        // "กิจกรรมทั้งหมด" -> open the task) to see the image mะลิ says was
        // just delivered -- this card only ever showed a download button,
        // never the image itself. Same MediaImagePreview used on Task
        // Detail (see ContentCardReview), so it's not squeezed here either.
        <div className="mb-3 space-y-3">
          {imageAssets.map((asset) => (
            <MediaImagePreview
              key={asset.sequence}
              src={asset.imageUrl as string}
              alt={asset.title}
              downloadName={`image-${asset.sequence}.png`}
            />
          ))}
        </div>
      ) : null}

      <DownloadContentButton
        taskTitle={taskTitle}
        taskId={taskId}
        workflowId={state.content.workflowId ?? undefined}
        hideTechnicalDetails={hideTechnicalDetails}
        contentWriter={state.content.contentWriter}
        imageCreator={state.content.imageCreator}
        videoCreator={state.content.videoCreator}
        publishTarget={state.content.publishTarget}
      />
    </div>
  );
}
