import { redirect } from "next/navigation";

// The Secretary Mali chat is now a floating widget mounted on every /app/*
// page (see src/app/app/layout.tsx + OwnerChatWidget) rather than its own
// page. Anyone with this URL bookmarked/open lands on the dashboard, where
// the chat widget is available via the floating button, instead of erroring.
export default function OwnerSecretaryMaliRedirectPage() {
  redirect("/app");
}
