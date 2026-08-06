"use client";

import { useMobileSidebar } from "@/components/layout/MobileSidebarProvider";

// Dims the page behind the off-canvas sidebar drawer and closes it on tap
// -- md:hidden since above that breakpoint the sidebar is back in normal
// flow (see OwnerSidebar.tsx) and isOpen no longer applies. z-30, below
// the drawer itself (z-40, OwnerSidebar.tsx) and well below the chat
// widget/upgrade modal (z-70/z-75/z-100, see OwnerChatWidget.tsx /
// UpgradeRequiredModal.tsx).
export default function MobileSidebarScrim() {
  const { isOpen, close } = useMobileSidebar();

  if (!isOpen) {
    return null;
  }

  return (
    <button
      type="button"
      aria-label="ปิดเมนู"
      onClick={close}
      className="fixed inset-0 z-30 bg-black/40 md:hidden"
    />
  );
}
