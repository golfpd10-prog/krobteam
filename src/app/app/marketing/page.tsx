import { redirect } from "next/navigation";

// "การตลาด" (Marketing) is merged into "กิจกรรมทั้งหมด" (Activity) --
// see src/app/app/activity/page.tsx.
export default function OwnerMarketingRedirectPage() {
  redirect("/app/activity");
}
