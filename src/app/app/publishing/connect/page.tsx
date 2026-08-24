import { redirect } from "next/navigation";

// Facebook App Review passed (Owner confirmed) -- the connection UI this
// used to lead to now lives only on Company's "การเชื่อมต่อ" tab. Kept as
// a redirect (not deleted) so old bookmarks/links still land somewhere
// real.
export default function PublishingConnectRedirectPage() {
  redirect("/app/company?tab=connections");
}
