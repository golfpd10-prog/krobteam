"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  messagesFromSessionResponse,
  type Message,
  type SessionMessagesResponse,
} from "@/lib/secretary-mali-chat-types";

// Persists the active thread id across full page reloads/new tabs (not
// just component remounts) -- see AGENTS.md bug report: the Owner wants
// Mali's conversation to survive closing the browser and coming back
// another day, the way Claude/ChatGPT threads do.
const SESSION_STORAGE_KEY = "mali-chat-session-id";

type ChatWidgetContextValue = {
  isOpen: boolean;
  openChat: () => void;
  closeChat: () => void;
  toggleChat: () => void;
  // Lets a command box embedded elsewhere on the page (e.g. the dashboard's
  // มะลิ card) submit a message through the exact same send path the chat
  // widget's own input uses (SecretaryMaliChat's submitQuestion), instead of
  // a second, duplicate implementation. Set here, opens the drawer so the
  // Owner sees the reply land, and is consumed (cleared) by the widget
  // instance of SecretaryMaliChat via useOptionalChatWidget().
  pendingMessage: string | null;
  submitMessage: (text: string) => void;
  clearPendingMessage: () => void;
  // The single shared conversation every "widget"-variant SecretaryMaliChat
  // instance under /app reads and writes -- the dashboard's embedded chat
  // and the floating drawer are two separately mounted instances of the
  // same component, and per the Owner's explicit ask they must show one
  // conversation with Mali, not two independently-tracked ones. See
  // conversation.isHydrating: true while a persisted sessionId's history is
  // still loading from the backend on first mount, so a widget instance can
  // show a loading state instead of briefly flashing "no messages yet".
  conversation: {
    sessionId: string | null;
    messages: Message[];
    setSessionId: (sessionId: string) => void;
    setMessages: (
      update: Message[] | ((current: Message[]) => Message[]),
    ) => void;
    startNewChat: () => void;
    isHydrating: boolean;
  };
};

const ChatWidgetContext =
  createContext<ChatWidgetContextValue | null>(null);

export function ChatWidgetProvider({
  tenantId,
  children,
}: {
  // Needed to hydrate a persisted session's history on mount
  // (/api/secretary-mali/sessions/[id] is tenant-scoped) -- null on
  // Admin-preview sessions with no real tenant, where persistence is
  // simply skipped.
  tenantId?: number | null;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [pendingMessage, setPendingMessage] =
    useState<string | null>(null);

  const [sessionId, setSessionIdState] =
    useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isHydrating, setIsHydrating] = useState(true);

  const hasHydratedRef = useRef(false);

  function setSessionId(nextSessionId: string) {
    setSessionIdState(nextSessionId);

    try {
      window.localStorage.setItem(
        SESSION_STORAGE_KEY,
        nextSessionId,
      );
    } catch {
      // Private browsing / storage disabled -- the conversation still
      // works for this tab, it just won't survive a reload.
    }
  }

  function startNewChat() {
    setSessionIdState(null);
    setMessages([]);

    try {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // See setSessionId.
    }
  }

  // Restores the persisted thread exactly once per page load, before any
  // widget instance renders its "no messages yet" empty state -- runs even
  // while the drawer is closed (w-0, still mounted) so the embedded
  // dashboard chat and the floating drawer both come up already hydrated.
  useEffect(() => {
    if (hasHydratedRef.current) {
      return;
    }

    hasHydratedRef.current = true;

    let isCancelled = false;

    // All setState calls live inside this async function (including the
    // early-exit ones) rather than directly in the effect body, so this
    // stays a single subscribe-to-an-external-system effect instead of
    // synchronously cascading renders on mount.
    async function hydrate() {
      let persistedSessionId: string | null = null;

      try {
        persistedSessionId = window.localStorage.getItem(
          SESSION_STORAGE_KEY,
        );
      } catch {
        persistedSessionId = null;
      }

      if (!persistedSessionId || !tenantId) {
        if (!isCancelled) {
          setIsHydrating(false);
        }
        return;
      }

      try {
        const response = await fetch(
          `/api/secretary-mali/sessions/${persistedSessionId}?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body =
          (await response.json()) as SessionMessagesResponse;

        if (!isCancelled) {
          setSessionIdState(persistedSessionId);
          setMessages(messagesFromSessionResponse(body));
        }
      } catch {
        // Resuming the last thread is a convenience -- a failed fetch just
        // leaves the Owner on a fresh conversation instead of blocking.
      } finally {
        if (!isCancelled) {
          setIsHydrating(false);
        }
      }
    }

    void hydrate();

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  const value: ChatWidgetContextValue = {
    isOpen,
    openChat: () => setIsOpen(true),
    closeChat: () => setIsOpen(false),
    toggleChat: () => setIsOpen((current) => !current),
    pendingMessage,
    submitMessage: (text: string) => {
      setPendingMessage(text);
      setIsOpen(true);
    },
    clearPendingMessage: () => setPendingMessage(null),
    conversation: {
      sessionId,
      messages,
      setSessionId,
      setMessages,
      startNewChat,
      isHydrating,
    },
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

/**
 * Same context, but returns null instead of throwing when there's no
 * ChatWidgetProvider ancestor -- SecretaryMaliChat renders both inside /app
 * (wrapped by the provider, variant="widget") and standalone on the Admin
 * /secretary-mali page (no provider, variant="page"), and only the former
 * needs the pending-message hookup.
 */
export function useOptionalChatWidget(): ChatWidgetContextValue | null {
  return useContext(ChatWidgetContext);
}
