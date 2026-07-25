"use client";

import { useState } from "react";

// Shared by ContentCardReview (task detail), ContentOutputPreview (chat's
// mid-flight ApprovalCard, Admin marketing workflow page), and
// ChatDownloadCard (chat's final delivered-result card) -- one place to fix
// the "image looks squeezed" bug (object-cover + max-w-xs cropped instead
// of showing the whole image) and the "download doesn't actually download
// the file" bug (the old flow only exported a .txt with a URL *reference*
// in it) once, instead of three times.
export default function MediaImagePreview({
  src,
  alt,
  downloadName,
}: {
  src: string;
  alt: string;
  downloadName: string;
}) {
  const [isExpanded, setIsExpanded] = useState(false);

  return (
    <>
      <div className="mt-1.5">
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          className="block cursor-zoom-in"
          aria-label={`ขยายดูภาพ ${alt}`}
        >
          <img
            src={src}
            alt={alt}
            className="max-h-96 w-auto max-w-full rounded-lg border border-slate-200 object-contain"
          />
        </button>

        {/* Same-origin URL under /media/... -- the browser downloads
            rather than navigates for the `download` attribute here, no JS
            blob-fetch needed (see the old DownloadContentButton, which
            only ever wrote a text summary with this URL *inside* it,
            never the file itself). */}
        <a
          href={src}
          download={downloadName}
          className="mt-1.5 inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:text-emerald-900 hover:underline"
        >
          ⇩ ดาวน์โหลดภาพ
        </a>
      </div>

      {isExpanded ? (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setIsExpanded(false)}
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/85 p-4"
        >
          <img
            src={src}
            alt={alt}
            className="max-h-full max-w-full rounded-lg object-contain"
          />

          <button
            type="button"
            onClick={() => setIsExpanded(false)}
            aria-label="ปิด"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-xl text-white hover:bg-white/20"
          >
            ✕
          </button>
        </div>
      ) : null}
    </>
  );
}
