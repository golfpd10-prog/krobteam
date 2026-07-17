import type { ContentWriterOutput } from "@/lib/content-writer";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import type { VideoCreatorOutput } from "@/lib/video-creator";

export function ContentPreview({
  employeeName,
  output,
}: {
  employeeName: string;
  output: ContentWriterOutput;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {employeeName} · เนื้อหา/แคปชั่น
      </p>

      {output.contentItems.map((item) => (
        <div
          key={item.sequence}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-sm font-bold text-slate-950">
            {item.sequence}. {item.title}
          </p>
          <p className="mt-1 text-xs font-semibold uppercase text-slate-500">
            {item.format} · {item.funnelStage}
          </p>
          <p className="mt-2 text-sm font-semibold text-slate-800">
            {item.hook}
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">
            {item.caption}
          </p>
          <p className="mt-2 text-sm font-semibold text-emerald-700">
            CTA: {item.callToAction}
          </p>
        </div>
      ))}
    </div>
  );
}

export function ImagePlanPreview({
  employeeName,
  output,
}: {
  employeeName: string;
  output: ImageCreatorOutput;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {employeeName} · แผนสร้างภาพ
        <span className="ml-2 font-normal normal-case text-slate-400">
          (ยังไม่มีไฟล์รูปจริงให้แสดง — แสดงเป็นแผนงานที่ AI จะใช้สร้างภาพ)
        </span>
      </p>

      {output.assets.map((asset) => (
        <div
          key={asset.sequence}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-sm font-bold text-slate-950">{asset.title}</p>
          <p className="mt-1 text-sm text-slate-700">
            {asset.visualConcept}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {asset.aspectRatio} · {asset.mood}
          </p>
        </div>
      ))}
    </div>
  );
}

export function VideoPlanPreview({
  employeeName,
  output,
}: {
  employeeName: string;
  output: VideoCreatorOutput;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {employeeName} · แผนสร้างวิดีโอ
        <span className="ml-2 font-normal normal-case text-slate-400">
          (ยังไม่มีไฟล์วิดีโอจริงให้แสดง — แสดงเป็นแผนงานที่ AI จะใช้สร้างวิดีโอ)
        </span>
      </p>

      {output.assets.map((asset) => (
        <div
          key={asset.sequence}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-sm font-bold text-slate-950">{asset.title}</p>
          <p className="mt-1 text-sm text-slate-700">
            {asset.videoConcept}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {asset.aspectRatio} · {asset.durationSeconds}s
          </p>
        </div>
      ))}
    </div>
  );
}
