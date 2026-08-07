import { redirect } from "next/navigation";

// Round 4 C3 (Owner decision, 2026-08-08): /app/publishing itself is now
// exactly what this page used to be (ConnectionsManager, same data/
// component) -- see /app/publishing/page.tsx's comment. Redirecting here
// instead of duplicating the same query+component in two files, so
// existing links/redirects into this path (SelectPagesForm.tsx's
// router.push after connecting a Page) still land somewhere real.
export default function PublishingConnectRedirectPage() {
  redirect("/app/publishing");
}
