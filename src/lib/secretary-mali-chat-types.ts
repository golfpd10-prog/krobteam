import type { ChatAttachment } from "@/lib/chat-attachments";

// Shared between SecretaryMaliChat (the chat UI, mounted both embedded in
// the dashboard and inside the floating widget drawer) and
// ChatWidgetProvider (which now owns the conversation state itself for
// "widget" variant instances -- see ChatWidgetProvider.tsx -- so both
// mount points render the exact same Mali conversation instead of two
// independently-tracked ones). Moved out of SecretaryMaliChat.tsx to avoid
// a circular import between the two.

export type Citation = {
  citationNumber: number;
  chunkId: number;
  documentTitle: string;
  documentSource: string | null;
  chunkIndex: number;
  chunkText: string;
  hybridScore: number;
};

export type SecretaryIntent =
  | "question"
  | "task_request"
  | "approval_request"
  | "scheduling"
  | "escalation"
  | "information_request"
  | "other";

export type SecretaryInsights = {
  persona: string;
  intent: SecretaryIntent;
  suggestedManager: string | null;
  suggestedAction: string | null;
  requiresApproval: boolean;
  summary: string;
};

export type MarketingWorkflowMeta = {
  // null for Owner sessions (the API route omits it) -- Admin still gets
  // the real Marketing Workflow ID.
  workflowId: number | null;
  approvalId: number | null;
  status: string;
};

export type Message = {
  id: string;
  role: "owner" | "mali";
  content: string;
  quickReplies?: string[] | null;
  citations?: Citation[];
  secretary?: SecretaryInsights;
  model?: string | null;
  totalTokens?: number | null;
  processingTimeMs?: number;
  taskCreated?: { id: number; title: string };
  marketingWorkflow?: MarketingWorkflowMeta | null;
  isAck?: boolean;
  download?: { taskId: number; taskTitle: string };
  attachments?: ChatAttachment[];
};

export type SessionSummary = {
  sessionId: string;
  startedAt: string;
  lastMessageAt: string;
  messageCount: number;
  lastUserMessage: string | null;
};

export type SessionMessageMetadata = {
  secretary?: SecretaryInsights;
  citations?: Citation[];
  taskCreated?: { id: number; title: string } | null;
  model?: string | null;
  totalTokens?: number | null;
  processingTimeMs?: number;
  marketingWorkflow?: MarketingWorkflowMeta | null;
  // Present on assistant-only turns written by the backend outside the
  // normal question/answer flow (e.g. approve-triggered file delivery) --
  // see appendFileDeliveryMessage.
  type?: "file_delivery";
  download?: { taskId: number; taskTitle: string } | null;
  attachments?: ChatAttachment[];
};

export type SessionMessagesResponse = {
  sessionId: string;
  messages: {
    userMessage: string | null;
    aiMessage: string | null;
    createdAt: string;
    metadata: SessionMessageMetadata | null;
  }[];
};

export function createMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Shared by ChatWidgetProvider (auto-hydrate on mount) and
 * SecretaryMaliChat (manual resume from the history list) -- turns the
 * raw message_logs rows /api/secretary-mali/sessions/[sessionId] returns
 * into the Message[] shape the chat UI renders.
 */
export function messagesFromSessionResponse(
  body: SessionMessagesResponse,
): Message[] {
  return body.messages.flatMap((row) => {
    const rowMessages: Message[] = [];

    if (row.userMessage) {
      rowMessages.push({
        id: createMessageId(),
        role: "owner",
        content: row.userMessage,
      });
    }

    if (row.aiMessage) {
      const metadata = row.metadata;

      rowMessages.push({
        id: createMessageId(),
        role: "mali",
        content: row.aiMessage,
        citations: metadata?.citations,
        secretary: metadata?.secretary,
        taskCreated: metadata?.taskCreated ?? undefined,
        model: metadata?.model,
        totalTokens: metadata?.totalTokens,
        processingTimeMs: metadata?.processingTimeMs,
        marketingWorkflow: metadata?.marketingWorkflow,
        download: metadata?.download ?? undefined,
        attachments: metadata?.attachments,
      });
    }

    return rowMessages;
  });
}
