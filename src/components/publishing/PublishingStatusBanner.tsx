"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

const FB_ERROR_MESSAGES: Record<string, string> = {
  invalid_state:
    "Your connection session expired or is invalid. Please try connecting again.",
  no_pages:
    "No Facebook Page found where this account is an admin",
  selection_expired:
    "Page selection timed out. Please connect again.",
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
          Successfully connected {fbConnected} Page(s)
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
