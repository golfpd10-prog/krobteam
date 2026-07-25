import MediaImagePreview from "@/components/marketing/MediaImagePreview";
import type { ContentWriterOutput } from "@/lib/content-writer";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import type { VideoCreatorOutput } from "@/lib/video-creator";

// Owner-facing surfaces (/app/*) must not show employeeName as-is -- it's
// the raw registry role string ("Content Writer", "Image Creator", ...),
// English and (via the uppercase heading style below) rendered in all
// caps. Rather than plumb an employeeKey->persona-name lookup through
// every caller just for this, hideTechnicalDetails simply drops it from
// the heading -- the generic Thai label alone is enough context here.
// item.format/item.funnelStage are raw AI-schema enum values (e.g.
// "image_post"), not Owner-facing copy at all, so those are hidden
// outright rather than translated.

export function ContentPreview({
  employeeName,
  output,
  hideTechnicalDetails,
}: {
  employeeName: string;
  output: ContentWriterOutput;
  hideTechnicalDetails?: boolean;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {hideTechnicalDetails ? "เนื้อหา/แคปชั่น" : `${employeeName} · เนื้อหา/แคปชั่น`}
      </p>

      {output.contentItems.map((item) => (
        <div
          key={item.sequence}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-sm font-bold text-slate-950">
            {item.sequence}. {item.title}
          </p>
          {hideTechnicalDetails ? null : (
            <p className="mt-1 text-xs font-semibold uppercase text-slate-500">
              {item.format} · {item.funnelStage}
            </p>
          )}
          <p className="mt-2 text-sm font-semibold text-slate-800">
            {item.hook}
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">
            {item.caption}
          </p>
          <p className="mt-2 text-sm font-semibold text-emerald-700">
            {hideTechnicalDetails ? "คำกระตุ้นให้ทำ" : "CTA"}: {item.callToAction}
          </p>
        </div>
      ))}
    </div>
  );
}

export function ImagePlanPreview({
  employeeName,
  output,
  hideTechnicalDetails,
}: {
  employeeName: string;
  output: ImageCreatorOutput;
  hideTechnicalDetails?: boolean;
}) {
  const allMissingImages = output.assets.every(
    (asset) => !asset.imageUrl,
  );

  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {hideTechnicalDetails ? "รูปภาพ" : `${employeeName} · รูปภาพ`}
        {allMissingImages ? (
          <span className="ml-2 font-normal normal-case text-slate-400">
            (ยังไม่มีไฟล์รูปจริงให้แสดง — แสดงเป็นแผนงานที่ AI จะใช้สร้างภาพ)
          </span>
        ) : null}
      </p>

      {output.assets.map((asset) => (
        <div
          key={asset.sequence}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          {asset.imageUrl ? (
            <div className="mb-3">
              <MediaImagePreview
                src={asset.imageUrl}
                alt={asset.title}
                downloadName={`image-${asset.sequence}.png`}
              />
            </div>
          ) : null}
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
  hideTechnicalDetails,
}: {
  employeeName: string;
  output: VideoCreatorOutput;
  hideTechnicalDetails?: boolean;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {hideTechnicalDetails ? "แผนสร้างวิดีโอ" : `${employeeName} · แผนสร้างวิดีโอ`}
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
