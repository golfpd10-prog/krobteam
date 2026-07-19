import { redirect } from "next/navigation";

// "อนุมัติ" (Approvals) as a separate page is gone -- pending approvals now
// show directly inside Task Detail (see src/app/app/tasks/[id]/page.tsx).
// Anyone with this URL bookmarked lands on the merged activity view.
export default function OwnerApprovalsRedirectPage() {
  redirect("/app/activity");
}
