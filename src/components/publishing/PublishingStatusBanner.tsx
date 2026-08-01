"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

const FB_ERROR_MESSAGES: Record<string, string> = {
  invalid_state:
    "เซสชันเชื่อมต่อหมดอายุหรือไม่ถูกต้อง กรุณาลองเชื่อมต่อใหม่",
  no_pages:
    "ไม่พบ Facebook Page ที่บัญชีนี้เป็นแอดมินอยู่",
  selection_expired:
    "หมดเวลาเลือก Page กรุณาเชื่อมต่อใหม่อีกครั้ง",
};

export default function PublishingStatusBanner() {
  return (
    <Suspense fallback={null}>
      <PublishingStatusBannerInner />
    </Suspense>
  );
}

function PublishingStatusBannerInner() {
  const searchParams = useSearchParams();
  const fbConnected = searchParams.get("fb_connected");
  const fbError = searchParams.get("fb_error");

  if (!fbConnected && !fbError) {
    return null;
  }

  return (
    <div className="mb-5">
      {fbConnected ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-[12.5px] font-semibold text-emerald-800">
          เชื่อมต่อสำเร็จ {fbConnected} Page
        </p>
      ) : null}

      {fbError ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
          {FB_ERROR_MESSAGES[fbError] ?? fbError}
        </p>
      ) : null}
    </div>
  );
}
