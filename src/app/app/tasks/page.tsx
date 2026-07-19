import { redirect } from "next/navigation";

// "งาน" (Tasks) list is merged into "กิจกรรมทั้งหมด" (Activity) --
// see src/app/app/activity/page.tsx. Anyone with this URL bookmarked
// lands on the merged view instead of erroring. Task *detail* pages
// (/app/tasks/[id]) are unaffected -- they keep this URL.
export default function OwnerTasksRedirectPage() {
  redirect("/app/activity");
}
