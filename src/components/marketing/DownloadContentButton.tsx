"use client";

import type { ContentWriterOutput } from "@/lib/content-writer";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import type { VideoCreatorOutput } from "@/lib/video-creator";

type DownloadContentButtonProps = {
  taskTitle: string;
  taskId: number;
  // Admin-only: the file's filename is always taskId-based (meaningful to
  // everyone), but the "Marketing Workflow ID" line in the exported text is
  // opt-in -- Owner call sites simply omit this prop rather than relying on
  // hideTechnicalDetails to blank an otherwise-present value.
  workflowId?: number;
  // Owner call sites pass content already run through
  // redactMarketingWorkflowContentForOwner (see marketing-content-preview.ts)
  // -- employeeName/funnelStage/etc. arrive blanked, not just hidden here.
  // hideTechnicalDetails additionally drops the now-empty labels/clauses
  // from the exported text instead of rendering them as "(...)" or trailing
  // colons with nothing after them.
  hideTechnicalDetails?: boolean;
  contentWriter: { employeeName: string; output: ContentWriterOutput } | null;
  imageCreator: { employeeName: string; output: ImageCreatorOutput } | null;
  videoCreator: { employeeName: string; output: VideoCreatorOutput } | null;
  publishTarget: string | null;
};

function buildExportText(props: DownloadContentButtonProps): string {
  const lines: string[] = [`เนื้อหาที่ AI สร้าง — ${props.taskTitle}`];

  if (props.workflowId !== undefined && !props.hideTechnicalDetails) {
    lines.push(`Marketing Workflow ID: ${props.workflowId}`);
  }

  lines.push("");

  if (props.contentWriter) {
    const heading =
      !props.hideTechnicalDetails && props.contentWriter.employeeName
        ? `=== เนื้อหา/แคปชั่น (${props.contentWriter.employeeName}) ===`
        : "=== เนื้อหา/แคปชั่น ===";

    lines.push(heading, "");

    for (const item of props.contentWriter.output.contentItems) {
      lines.push(`${item.sequence}. ${item.title}`);

      if (item.format && !(props.hideTechnicalDetails && !item.funnelStage)) {
        lines.push(
          item.funnelStage
            ? `รูปแบบ: ${item.format} · ขั้นตอน: ${item.funnelStage}`
            : `รูปแบบ: ${item.format}`,
        );
      }

      lines.push(
        `Hook: ${item.hook}`,
        "Caption:",
        item.caption,
        `CTA: ${item.callToAction}`,
        "",
      );
    }
  }

  if (props.imageCreator) {
    const heading =
      !props.hideTechnicalDetails && props.imageCreator.employeeName
        ? `=== แผนสร้างภาพ (${props.imageCreator.employeeName}) ===`
        : "=== แผนสร้างภาพ ===";

    lines.push(heading, "");

    for (const asset of props.imageCreator.output.assets) {
      lines.push(
        `- ${asset.title}`,
        `  ${asset.visualConcept}`,
        `  (${asset.aspectRatio} · ${asset.mood})`,
      );

      if (asset.imageUrl) {
        // Relative (/media/...) on its own, so make it a full URL for a
        // plain-text file that may be opened outside the browser tab it
        // was downloaded from.
        lines.push(
          `  ไฟล์รูปภาพ: ${window.location.origin}${asset.imageUrl}`,
        );
      }

      lines.push("");
    }
  }

  if (props.videoCreator) {
    const heading =
      !props.hideTechnicalDetails && props.videoCreator.employeeName
        ? `=== แผนสร้างวิดีโอ (${props.videoCreator.employeeName}) ===`
        : "=== แผนสร้างวิดีโอ ===";

    lines.push(heading, "");

    for (const asset of props.videoCreator.output.assets) {
      lines.push(
        `- ${asset.title}`,
        `  ${asset.videoConcept}`,
        `  (${asset.aspectRatio} · ${asset.durationSeconds}s)`,
        "",
      );
    }
  }

  lines.push(
    "=== Publish Target ===",
    props.publishTarget ?? "ยังไม่มีข้อมูล Publish Target",
    "",
  );

  return lines.join("\n");
}

export default function DownloadContentButton(
  props: DownloadContentButtonProps,
) {
  const hasContent =
    props.contentWriter || props.imageCreator || props.videoCreator;

  function handleDownload() {
    const text = buildExportText(props);
    const blob = new Blob([text], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = `content-task-${props.taskId}.txt`;
    link.click();

    URL.revokeObjectURL(url);
  }

  if (!hasContent) {
    return null;
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 20 20"
        fill="currentColor"
        className="h-4 w-4"
        aria-hidden="true"
      >
        <path d="M10 12.5a.75.75 0 0 1-.75-.75v-6a.75.75 0 0 1 1.5 0v6a.75.75 0 0 1-.75.75Z" />
        <path d="M6.22 9.22a.75.75 0 0 1 1.06 0L10 11.94l2.72-2.72a.75.75 0 1 1 1.06 1.06l-3.25 3.25a.75.75 0 0 1-1.06 0L6.22 10.28a.75.75 0 0 1 0-1.06Z" />
        <path d="M4 13a.75.75 0 0 1 .75.75v1.5c0 .414.336.75.75.75h9a.75.75 0 0 0 .75-.75v-1.5a.75.75 0 0 1 1.5 0v1.5A2.25 2.25 0 0 1 14.5 17.5h-9A2.25 2.25 0 0 1 3.25 15.25v-1.5A.75.75 0 0 1 4 13Z" />
      </svg>
      ดาวน์โหลดข้อความเนื้อหา
    </button>
  );
}
