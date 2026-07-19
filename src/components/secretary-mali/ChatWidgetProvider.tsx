"use client";

import {
  createContext,
  useContext,
  useState,
  type ReactNode,
} from "react";

type ChatWidgetContextValue = {
  isOpen: boolean;
  openChat: () => void;
  closeChat: () => void;
  toggleChat: () => void;
};

const ChatWidgetContext =
  createContext<ChatWidgetContextValue | null>(null);

export function ChatWidgetProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);

  const value: ChatWidgetContextValue = {
    isOpen,
    openChat: () => setIsOpen(true),
    closeChat: () => setIsOpen(false),
    toggleChat: () => setIsOpen((current) => !current),
  };

  return (
    <ChatWidgetContext.Provider value={value}>
      {children}
    </ChatWidgetContext.Provider>
  );
}

/** Lets any page under /app/* (e.g. "คุยกับมะลิ" / "+ สั่งงานใหม่" buttons) open the floating chat drawer without prop-drilling through the layout. */
export function useChatWidget(): ChatWidgetContextValue {
  const context = useContext(ChatWidgetContext);

  if (!context) {
    throw new Error(
      "useChatWidget must be used within ChatWidgetProvider",
    );
  }

  return context;
}
