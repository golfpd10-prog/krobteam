import { redirect } from "next/navigation";

// Facebook App Review passed and the Owner confirmed the connection UI
// should live only on Company's "การเชื่อมต่อ" tab from here on (this page
// used to be the App-Review-era standalone Facebook connection manager --
// AppReviewNotice.tsx/PublishingStatusBanner.tsx and the rest of that UI
// are gone now, moved into ConnectionsManager.tsx). Kept as a
// server-side redirect (not deleted outright) so old bookmarks/links
// still land somewhere real, and so facebook/callback/route.ts's redirect
// target continues to resolve even before its own URL is updated
// everywhere. Forwards fb_connected/fb_error so a mid-flight OAuth
// redirect that still points here (or an old bookmark with those params)
// doesn't silently drop the message.
export default async function PublishingPage({
  searchParams,
}: {
  searchParams: Promise<{ fb_connected?: string; fb_error?: string }>;
}) {
  const { fb_connected, fb_error } = await searchParams;

  const params = new URLSearchParams({ tab: "connections" });
  if (fb_connected) params.set("fb_connected", fb_connected);
  if (fb_error) params.set("fb_error", fb_error);

  redirect(`/app/company?${params.toString()}`);
}
