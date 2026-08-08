import { redirect } from "next/navigation";

// Round 6 (Owner confirmed): Knowledge Base management moved into Company's
// own tab (embedded KnowledgeBaseManager, see CompanyTabs.tsx) -- this
// route stays alive as a redirect so existing links/bookmarks (including
// Mali's empty-KB message, SecretaryMaliChat.tsx) keep working unchanged.
export default function OwnerKnowledgeBasesRedirect() {
  redirect("/app/company?tab=knowledge");
}
