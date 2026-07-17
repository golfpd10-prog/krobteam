"use client";

import type { ContentWriterOutput } from "@/lib/content-writer";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import type { VideoCreatorOutput } from "@/lib/video-creator";

type DownloadContentButtonProps = {
  taskTitle: string;
  workflowId: number;
  contentWriter: { employeeName: string; output: ContentWriterOutput } | null;
  imageCreator: { employeeName: string; output: ImageCreatorOutput } | null;
  videoCreator: { employeeName: string; output: VideoCreatorOutput } | null;
  publishTarget: string | null;
};

function buildExportText(props: DownloadContentButtonProps): string {
  const lines: string[] = [
    `เนื้อหาที่ AI สร้าง — ${props.taskTitle}`,
    `Marketing Workflow ID: ${props.workflowId}`,
    "",
  ];

  if (props.contentWriter) {
    lines.push(
      `=== เนื้อหา/แคปชั่น (${props.contentWriter.employeeName}) ===`,
      "",
    );

    for (const item of props.contentWriter.output.contentItems) {
      lines.push(
        `${item.sequence}. ${item.title}`,
        `รูปแบบ: ${item.format} · ขั้นตอน: ${item.funnelStage}`,
        `Hook: ${item.hook}`,
        "Caption:",
        item.caption,
        `CTA: ${item.callToAction}`,
        "",
      );
    }
  }

  if (props.imageCreator) {
    lines.push(
      `=== แผนสร้างภาพ (${props.imageCreator.employeeName}) ===`,
      "",
    );

    for (const asset of props.imageCreator.output.assets) {
      lines.push(
        `- ${asset.title}`,
        `  ${asset.visualConcept}`,
        `  (${asset.aspectRatio} · ${asset.mood})`,
        "",
      );
    }
  }

  if (props.videoCreator) {
    lines.push(
      `=== แผนสร้างวิดีโอ (${props.videoCreator.employeeName}) ===`,
      "",
    );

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
    link.download = `marketing-workflow-${props.workflowId}-content.txt`;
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
      className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
    >
      ดาวน์โหลดผลงาน (.txt)
    </button>
  );
}
