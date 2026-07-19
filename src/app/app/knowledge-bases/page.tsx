import { redirect } from "next/navigation";

// "คลังความรู้" was renamed to "ข้อมูลบริษัท" in the Owner Mode redesign.
export default function OwnerKnowledgeBasesRedirectPage() {
  redirect("/app/company");
}
