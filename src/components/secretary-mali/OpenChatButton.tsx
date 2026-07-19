"use client";

import type { ReactNode } from "react";

import { useChatWidget } from "@/components/secretary-mali/ChatWidgetProvider";

export default function OpenChatButton({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const { openChat } = useChatWidget();

  return (
    <button type="button" onClick={openChat} className={className}>
      {children}
    </button>
  );
}
