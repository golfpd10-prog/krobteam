"use client";

import type { FormEvent } from "react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { SecretaryKnowledgeBase } from "@/app/secretary-mali/page";
import ChatAttachments from "@/components/secretary-mali/ChatAttachments";
import ChatDownloadCard from "@/components/secretary-mali/ChatDownloadCard";
import TaskDraftPanel from "@/components/tasks/TaskDraftPanel";
import TaskStatusCard, {
  type ChatAppendedMessage,
} from "@/components/tasks/TaskStatusCard";
import type { ChatAttachment } from "@/lib/chat-attachments";

type Citation = {
  citationNumber: number;
  chunkId: number;
  documentTitle: string;
  documentSource: string | null;
  chunkIndex: number;
  chunkText: string;
  hybridScore: number;
};

type SecretaryIntent =
  | "question"
  | "task_request"
  | "approval_request"
  | "scheduling"
  | "escalation"
  | "information_request"
  | "other";

type SecretaryInsights = {
  persona: string;
  intent: SecretaryIntent;
  suggestedManager: string | null;
  suggestedAction: string | null;
  requiresApproval: boolean;
  summary: string;
};

type MarketingWorkflowMeta = {
  // null for Owner sessions (the API route omits it) -- Admin still gets
  // the real Marketing Workflow ID.
  workflowId: number | null;
  approvalId: number | null;
  status: string;
};

type SecretaryMaliResponse = {
  sessionId: string;
  question: string;
  answer: string;
  resultCount: number;
  citations: Citation[];
  secretary: SecretaryInsights;
  taskCreated: { id: number; title: string } | null;
  generation: {
    model: string | null;
    totalTokens: number | null;
  };
  processingTimeMs: number;
  // The API's full Marketing Workflow result carries a lot more (steps,
  // summary, requestText, ...) -- only the fields the chat UI actually
  // reads are declared here.
  marketingWorkflow?: {
    workflowId: number | null;
    status: string;
    approval: { id: number; status: string } | null;
  } | null;
};

type ErrorResponse = {
  error?: string;
  message?: string;
};

type Message = {
  id: string;
  role: "owner" | "mali";
  content: string;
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

const INTENT_LABELS: Record<SecretaryIntent, string> = {
  question: "คำถามทั่วไป",
  task_request: "คำขอมอบหมายงาน",
  approval_request: "คำขออนุมัติ",
  scheduling: "การนัดหมาย",
  escalation: "ต้องยกระดับ",
  information_request: "ขอข้อมูล",
  other: "อื่น ๆ",
};

type SecretaryMaliChatProps = {
  knowledgeBases: SecretaryKnowledgeBase[];
  // Owner-facing surfaces (/app/*) must not leak model name/token
  // count/processing time, nor the Workflow/Approval ID toggle -- Admin
  // keeps seeing both, so this defaults to false rather than being forked
  // into a separate component.
  hideTechnicalDetails?: boolean;
  // "widget" (Owner Mode redesign) drops the session-history sidebar, the
  // มะลิ name/avatar header, and the Knowledge Base picker -- that chrome
  // now lives in OwnerChatWidget's drawer shell, and a shop has one
  // Knowledge Base in practice so auto-selecting the first one loses no
  // real functionality. Everything else (ask/answer, approve-in-chat,
  // downloads, attachments) is unchanged -- same component, same state.
  variant?: "page" | "widget";
};

type SessionSummary = {
  sessionId: string;
  startedAt: string;
  lastMessageAt: string;
  messageCount: number;
  lastUserMessage: string | null;
};

type SessionMessageMetadata = {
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

type SessionMessagesResponse = {
  sessionId: string;
  messages: {
    userMessage: string | null;
    aiMessage: string | null;
    createdAt: string;
    metadata: SessionMessageMetadata | null;
  }[];
};

function createMessageId(): string {
  return `${Date.now()}-${Math.random()
    .toString(36)
    .slice(2)}`;
}

function formatScore(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength
    ? `${value.slice(0, maxLength - 3)}...`
    : value;
}

function formatSessionTime(value: string): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

function deriveDraftTitle(secretary: SecretaryInsights): string {
  const source = secretary.suggestedAction || secretary.summary;
  return truncate(source, 80);
}

function TaskDraftAction({
  message,
  tenant,
  isDrafting,
  hideTechnicalDetails,
  onOpenDraft,
  onCancelDraft,
  onCreated,
  onAppendMessage,
}: {
  message: Message;
  tenant: { tenantId: number; tenantName: string } | null;
  isDrafting: boolean;
  hideTechnicalDetails?: boolean;
  onOpenDraft: () => void;
  onCancelDraft: () => void;
  onCreated: (task: { id: number; title: string }) => void;
  onAppendMessage: (message: ChatAppendedMessage) => void;
}) {
  if (
    message.role !== "mali" ||
    !message.secretary ||
    message.secretary.intent !== "task_request"
  ) {
    return null;
  }

  if (message.taskCreated) {
    return (
      <TaskStatusCard
        taskId={message.taskCreated.id}
        initialTitle={message.taskCreated.title}
        onAppendMessage={onAppendMessage}
        hideTechnicalDetails={hideTechnicalDetails}
      />
    );
  }

  if (isDrafting) {
    if (!tenant) {
      return null;
    }

    return (
      <TaskDraftPanel
        tenantId={tenant.tenantId}
        tenantName={tenant.tenantName}
        initialTitle={deriveDraftTitle(message.secretary)}
        initialDescription={
          message.secretary.summary || message.content
        }
        suggestedManagerName={message.secretary.suggestedManager}
        onCreated={onCreated}
        onCancel={onCancelDraft}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={onOpenDraft}
      className="mt-4 rounded-xl border border-emerald-300 bg-white px-4 py-2 text-sm font-bold text-emerald-700 hover:bg-emerald-50"
    >
      Create Task from this
    </button>
  );
}

function MarketingWorkflowTechnicalDetails({
  marketingWorkflow,
}: {
  marketingWorkflow: MarketingWorkflowMeta;
}) {
  const [showTechnical, setShowTechnical] = useState(false);

  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <button
        type="button"
        onClick={() => setShowTechnical((current) => !current)}
        className="text-xs font-bold text-slate-500 underline decoration-dotted underline-offset-4 hover:text-slate-700"
      >
        {showTechnical
          ? "ซ่อนรายละเอียดทางเทคนิค"
          : "ดูรายละเอียดทางเทคนิค"}
      </button>

      {showTechnical ? (
        <dl className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
          {marketingWorkflow.workflowId !== null ? (
            <div>
              <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Workflow ID
              </dt>
              <dd className="mt-1 text-sm text-slate-800">
                {marketingWorkflow.workflowId}
              </dd>
            </div>
          ) : null}

          {marketingWorkflow.approvalId !== null ? (
            <div>
              <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Approval ID
              </dt>
              <dd className="mt-1 text-sm text-slate-800">
                {marketingWorkflow.approvalId}
              </dd>
            </div>
          ) : null}

          <div>
            <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Status
            </dt>
            <dd className="mt-1 text-sm text-slate-800">
              {marketingWorkflow.status}
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

export default function SecretaryMaliChat({
  knowledgeBases,
  hideTechnicalDetails,
  variant = "page",
}: SecretaryMaliChatProps) {
  const isWidget = variant === "widget";
  const [knowledgeBaseId, setKnowledgeBaseId] =
    useState(
      knowledgeBases[0]
        ? String(knowledgeBases[0].id)
        : "",
    );

  const [sessionId, setSessionId] =
    useState<string | null>(null);

  const [messages, setMessages] =
    useState<Message[]>([]);

  const [input, setInput] = useState("");
  const [error, setError] =
    useState<string | null>(null);

  const [isLoading, setIsLoading] =
    useState(false);

  const [draftMessageId, setDraftMessageId] =
    useState<string | null>(null);

  const [pastSessions, setPastSessions] =
    useState<SessionSummary[]>([]);

  const [isResumingSession, setIsResumingSession] =
    useState<string | null>(null);

  const bottomRef =
    useRef<HTMLDivElement | null>(null);

  const selectedKnowledgeBase = useMemo(
    () =>
      knowledgeBases.find(
        (knowledgeBase) =>
          String(knowledgeBase.id) ===
          knowledgeBaseId,
      ) ?? null,
    [knowledgeBaseId, knowledgeBases],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({
      behavior: "smooth",
    });
  }, [messages, isLoading]);

  async function fetchSessions(tenantId: number) {
    try {
      const response = await fetch(
        `/api/secretary-mali/sessions?tenantId=${tenantId}`,
        { cache: "no-store" },
      );

      if (!response.ok) {
        return;
      }

      const body = (await response.json()) as {
        sessions: SessionSummary[];
      };

      setPastSessions(body.sessions);
    } catch {
      // Sidebar history is a convenience layer -- a failed fetch should
      // not block the Owner from continuing the current conversation.
    }
  }

  useEffect(() => {
    if (!selectedKnowledgeBase) {
      return;
    }

    let isCancelled = false;
    const tenantId = selectedKnowledgeBase.tenantId;

    async function loadSessions() {
      try {
        const response = await fetch(
          `/api/secretary-mali/sessions?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as {
          sessions: SessionSummary[];
        };

        if (!isCancelled) {
          setPastSessions(body.sessions);
        }
      } catch {
        // Sidebar history is a convenience layer -- a failed fetch
        // should not block the Owner from continuing the conversation.
      }
    }

    void loadSessions();

    return () => {
      isCancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKnowledgeBase?.tenantId]);

  function resetConversation() {
    setSessionId(null);
    setMessages([]);
    setInput("");
    setError(null);
  }

  async function handleResumeSession(session: SessionSummary) {
    if (!selectedKnowledgeBase || isLoading) {
      return;
    }

    setIsResumingSession(session.sessionId);
    setError(null);

    try {
      const response = await fetch(
        `/api/secretary-mali/sessions/${session.sessionId}?tenantId=${selectedKnowledgeBase.tenantId}`,
        { cache: "no-store" },
      );

      if (!response.ok) {
        throw new Error("ไม่สามารถโหลดประวัติแชทนี้ได้");
      }

      const body =
        (await response.json()) as SessionMessagesResponse;

      const resumedMessages: Message[] = body.messages.flatMap(
        (row) => {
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
        },
      );

      setSessionId(session.sessionId);
      setMessages(resumedMessages);
      setInput("");
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "ไม่สามารถโหลดประวัติแชทนี้ได้",
      );
    } finally {
      setIsResumingSession(null);
    }
  }

  function handleTaskCreated(
    messageId: string,
    task: { id: number; title: string },
  ) {
    setMessages((current) =>
      current.map((message) =>
        message.id === messageId
          ? { ...message, taskCreated: task }
          : message,
      ),
    );

    setDraftMessageId((current) =>
      current === messageId ? null : current,
    );
  }

  function handleAppendMaliMessage(
    appended: ChatAppendedMessage,
  ) {
    setMessages((current) => [
      ...current,
      {
        id: createMessageId(),
        role: "mali",
        content: appended.content,
        download: appended.download,
        attachments: appended.attachments,
      },
    ]);
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const question = input.trim();

    if (!question) {
      setError("กรุณาพิมพ์ข้อความถึงมะลิ");
      return;
    }

    if (!selectedKnowledgeBase) {
      setError(
        "ไม่พบ Knowledge Base ที่พร้อมใช้งาน",
      );
      return;
    }

    const ownerMessage: Message = {
      id: createMessageId(),
      role: "owner",
      content: question,
    };

    // Owner sees an immediate reply instead of silence while the request
    // (which can take minutes for a Marketing Workflow) is in flight -- a
    // real secretary acknowledges before going to check on something.
    const ackMessage: Message = {
      id: createMessageId(),
      role: "mali",
      content: "ได้ค่ะบอส มะลิดำเนินการให้ค่ะ",
      isAck: true,
    };

    setMessages((current) => [
      ...current,
      ownerMessage,
      ackMessage,
    ]);

    setInput("");
    setError(null);
    setIsLoading(true);

    try {
      const response = await fetch(
        "/api/secretary-mali/chat",
        {
          method: "POST",
          headers: {
            "Content-Type":
              "application/json",
          },
          body: JSON.stringify({
            question,
            tenantId:
              selectedKnowledgeBase.tenantId,
            knowledgeBaseId:
              selectedKnowledgeBase.id,
            topK: 5,
            sessionId,
          }),
        },
      );

      const body = (await response.json()) as
        | SecretaryMaliResponse
        | ErrorResponse;

      if (!response.ok) {
        const errorBody =
          body as ErrorResponse;

        throw new Error(
          errorBody.message ||
            errorBody.error ||
            "มะลิไม่สามารถประมวลผลคำสั่งได้",
        );
      }

      const result =
        body as SecretaryMaliResponse;

      setSessionId(result.sessionId);

      setMessages((current) => [
        ...current,
        {
          id: createMessageId(),
          role: "mali",
          content: result.answer,
          citations: result.citations,
          secretary: result.secretary,
          taskCreated: result.taskCreated ?? undefined,
          model: result.generation.model,
          totalTokens:
            result.generation.totalTokens,
          processingTimeMs:
            result.processingTimeMs,
          marketingWorkflow: result.marketingWorkflow
            ? {
                workflowId: result.marketingWorkflow.workflowId,
                approvalId:
                  result.marketingWorkflow.approval?.id ?? null,
                status: result.marketingWorkflow.status,
              }
            : undefined,
        },
      ]);

      void fetchSessions(selectedKnowledgeBase.tenantId);
    } catch (caughtError) {
      setMessages((current) =>
        current.filter(
          (message) =>
            message.id !== ownerMessage.id &&
            message.id !== ackMessage.id,
        ),
      );

      setInput(question);

      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างประมวลผล",
      );
    } finally {
      setIsLoading(false);
    }
  }

  if (knowledgeBases.length === 0) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="font-bold text-amber-950">
          มะลิยังไม่พร้อมใช้งาน
        </h2>

        <p className="mt-2 text-sm text-amber-800">
          กรุณาสร้าง Knowledge Base
          และเพิ่มเอกสารของบริษัทก่อน
        </p>
      </section>
    );
  }

  return (
    <div
      className={
        isWidget
          ? "flex h-full min-h-0 flex-col"
          : "flex flex-col gap-6 lg:flex-row lg:items-start"
      }
    >
      {isWidget ? null : (
      <aside className="w-full shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:w-72">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-bold text-slate-950">
            ประวัติการสนทนา
          </h3>
        </div>

        <div className="max-h-[600px] overflow-y-auto">
          {pastSessions.length === 0 ? (
            <p className="px-5 py-4 text-sm text-slate-500">
              ยังไม่มีประวัติการสนทนา
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {pastSessions.map((session) => (
                <li key={session.sessionId}>
                  <button
                    type="button"
                    onClick={() =>
                      void handleResumeSession(session)
                    }
                    disabled={
                      isLoading ||
                      isResumingSession === session.sessionId
                    }
                    className={[
                      "block w-full px-5 py-3 text-left hover:bg-slate-50 disabled:cursor-not-allowed",
                      session.sessionId === sessionId
                        ? "bg-emerald-50"
                        : "",
                    ].join(" ")}
                  >
                    <p className="line-clamp-2 text-sm font-semibold text-slate-800">
                      {session.lastUserMessage ||
                        "(ไม่มีข้อความ)"}
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      {isResumingSession === session.sessionId
                        ? "กำลังโหลด..."
                        : formatSessionTime(
                            session.lastMessageAt,
                          )}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
      )}

      <section
        className={
          isWidget
            ? "flex min-h-0 flex-1 flex-col"
            : "min-w-0 flex-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
        }
      >
      {isWidget ? null : (
      <header className="border-b border-slate-200 px-6 py-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-600 text-sm font-bold text-white">
              ML
            </div>

            <div>
              <h2 className="text-lg font-bold text-slate-950">
                มะลิ
              </h2>

              <p className="text-sm text-slate-600">
                Secretary · Chief of Staff
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={resetConversation}
            disabled={
              isLoading ||
              (messages.length === 0 &&
                !sessionId)
            }
            className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400"
          >
            New Conversation
          </button>
        </div>
      </header>
      )}

      {isWidget ? null : (
      <div className="border-b border-slate-200 bg-slate-50 px-6 py-4">
        <label
          htmlFor="mali-knowledge-base"
          className="text-sm font-bold text-slate-800"
        >
          Company Knowledge
        </label>

        <select
          id="mali-knowledge-base"
          value={knowledgeBaseId}
          disabled={isLoading}
          onChange={(event) => {
            setKnowledgeBaseId(
              event.target.value,
            );
            resetConversation();
          }}
          className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
        >
          {knowledgeBases.map(
            (knowledgeBase) => (
              <option
                key={knowledgeBase.id}
                value={knowledgeBase.id}
              >
                {knowledgeBase.tenantName} —{" "}
                {knowledgeBase.name}
              </option>
            ),
          )}
        </select>

        {selectedKnowledgeBase ? (
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold text-slate-600">
            <span className="rounded-full bg-white px-3 py-1 ring-1 ring-slate-200">
              {selectedKnowledgeBase.documentCount}{" "}
              Documents
            </span>

            <span className="rounded-full bg-white px-3 py-1 ring-1 ring-slate-200">
              {selectedKnowledgeBase.chunkCount}{" "}
              Chunks
            </span>

            {sessionId ? (
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-emerald-800">
                Active Session
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      )}

      <div
        className={
          isWidget
            ? "flex-1 overflow-y-auto px-4 py-4"
            : "min-h-[460px] bg-slate-100 px-4 py-6 sm:px-6"
        }
      >
        {messages.length === 0 ? (
          <div className="flex min-h-[400px] items-center justify-center">
            <div className="max-w-md text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-600 text-lg font-bold text-white">
                ML
              </div>

              <h3 className="mt-5 text-xl font-bold text-slate-950">
                สวัสดีค่ะ มะลิพร้อมแล้ว
              </h3>

              <p className="mt-2 text-sm leading-6 text-slate-600">
                คุณสามารถถามข้อมูลบริษัท
                หรือสั่งให้มะลิช่วยตรวจสอบข้อมูลจาก
                Company Brain ได้ค่ะ
              </p>

              <button
                type="button"
                onClick={() =>
                  setInput(
                    "สรุปโครงสร้างทีมของ Goblin AI ให้ฉัน",
                  )
                }
                className="mt-5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                ใช้คำสั่งตัวอย่าง
              </button>
            </div>
          </div>
        ) : (
          <div
            className={
              isWidget
                ? "space-y-4"
                : "mx-auto max-w-4xl space-y-6"
            }
          >
            {messages.map((message) => (
              <div
                key={message.id}
                className={[
                  "flex",
                  message.role === "owner"
                    ? "justify-end"
                    : "justify-start",
                ].join(" ")}
              >
                <div
                  className={[
                    "max-w-[90%] px-5 py-4 sm:max-w-[80%]",
                    message.role === "owner"
                      ? "rounded-2xl rounded-br-md bg-emerald-600 text-white"
                      : "rounded-2xl rounded-bl-md border border-slate-200 bg-white text-slate-900 shadow-sm",
                  ].join(" ")}
                >
                  {message.role === "mali" ? (
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-emerald-700">
                      มะลิ
                    </p>
                  ) : null}

                  <p className="whitespace-pre-wrap text-sm leading-7">
                    {message.content}
                  </p>

                  {message.secretary ? (
                    <div className="mt-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                      <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                        บทสรุปเลขาฯ
                      </p>

                      <p className="text-sm leading-6 text-emerald-950">
                        {
                          message.secretary
                            .summary
                        }
                      </p>

                      <div className="flex flex-wrap gap-2 text-[11px] font-bold text-emerald-800">
                        {!hideTechnicalDetails ? (
                          <span className="rounded-full bg-white px-3 py-1 ring-1 ring-emerald-200">
                            Intent:{" "}
                            {
                              INTENT_LABELS[
                                message.secretary
                                  .intent
                              ]
                            }
                          </span>
                        ) : null}

                        {message.secretary
                          .suggestedManager ? (
                          <span className="rounded-full bg-white px-3 py-1 ring-1 ring-emerald-200">
                            มอบหมาย:{" "}
                            {
                              message.secretary
                                .suggestedManager
                            }
                          </span>
                        ) : null}

                        {message.secretary
                          .suggestedAction ? (
                          <span className="rounded-full bg-white px-3 py-1 ring-1 ring-emerald-200">
                            ขั้นตอนถัดไป:{" "}
                            {
                              message.secretary
                                .suggestedAction
                            }
                          </span>
                        ) : null}

                        {message.secretary
                          .requiresApproval ? (
                          <span className="rounded-full bg-amber-100 px-3 py-1 text-amber-900 ring-1 ring-amber-300">
                            ต้องรออนุมัติจาก Owner
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  <TaskDraftAction
                    message={message}
                    tenant={
                      selectedKnowledgeBase
                        ? {
                            tenantId:
                              selectedKnowledgeBase.tenantId,
                            tenantName:
                              selectedKnowledgeBase.tenantName,
                          }
                        : null
                    }
                    isDrafting={
                      draftMessageId === message.id
                    }
                    onOpenDraft={() =>
                      setDraftMessageId(message.id)
                    }
                    onCancelDraft={() =>
                      setDraftMessageId(null)
                    }
                    onCreated={(task) =>
                      handleTaskCreated(message.id, task)
                    }
                    onAppendMessage={handleAppendMaliMessage}
                    hideTechnicalDetails={hideTechnicalDetails}
                  />

                  {message.download ? (
                    <ChatDownloadCard
                      taskId={message.download.taskId}
                      taskTitle={message.download.taskTitle}
                      hideTechnicalDetails={hideTechnicalDetails}
                    />
                  ) : null}

                  {message.attachments?.length ? (
                    <ChatAttachments
                      attachments={message.attachments}
                    />
                  ) : null}

                  {message.marketingWorkflow && !hideTechnicalDetails ? (
                    <MarketingWorkflowTechnicalDetails
                      marketingWorkflow={message.marketingWorkflow}
                    />
                  ) : null}

                  {message.citations?.length && !hideTechnicalDetails ? (
                    <div className="mt-5 space-y-2 border-t border-slate-200 pt-4">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Sources
                      </p>

                      {message.citations.map(
                        (citation) => (
                          <details
                            key={
                              citation.chunkId
                            }
                            className="rounded-xl border border-slate-200 bg-slate-50"
                          >
                            <summary className="cursor-pointer px-4 py-3 text-sm font-bold text-slate-800">
                              [
                              {
                                citation.citationNumber
                              }
                              ]{" "}
                              {
                                citation.documentTitle
                              }
                            </summary>

                            <div className="border-t border-slate-200 px-4 py-4">
                              <p className="whitespace-pre-wrap text-sm leading-7 text-slate-700">
                                {
                                  citation.chunkText
                                }
                              </p>

                              <p className="mt-3 text-xs font-bold text-emerald-700">
                                Hybrid{" "}
                                {formatScore(
                                  citation.hybridScore,
                                )}
                              </p>
                            </div>
                          </details>
                        ),
                      )}
                    </div>
                  ) : null}

                  {message.role === "mali" && !hideTechnicalDetails ? (
                    <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200 pt-3 text-[11px] font-semibold text-slate-500">
                      {message.model ? (
                        <span>
                          {message.model}
                        </span>
                      ) : null}

                      {message.totalTokens !==
                      null ? (
                        <span>
                          {message.totalTokens}{" "}
                          tokens
                        </span>
                      ) : null}

                      {message.processingTimeMs ? (
                        <span>
                          {message.processingTimeMs.toLocaleString()}{" "}
                          ms
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}

            {isLoading ? (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-bl-md border border-slate-200 bg-white px-5 py-4 shadow-sm">
                  <p className="text-sm font-semibold text-slate-600">
                    มะลิกำลังตรวจสอบข้อมูล...
                  </p>
                </div>
              </div>
            ) : null}

            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className={
          isWidget
            ? "border-t border-slate-200 p-3"
            : "border-t border-slate-200 p-4 sm:p-6"
        }
      >
        <textarea
          value={input}
          onChange={(event) =>
            setInput(event.target.value)
          }
          disabled={isLoading}
          rows={isWidget ? 2 : 3}
          maxLength={4000}
          placeholder="พิมพ์คำถามหรือคำสั่งถึงมะลิ..."
          className="w-full resize-y rounded-xl border border-slate-300 px-4 py-3 text-sm leading-6 text-slate-950 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
        />

        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {error ? (
              <p className="text-sm font-semibold text-red-700">
                {error}
              </p>
            ) : (
              <p className="text-xs text-slate-500">
                {input.length}/4000
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={
              isLoading || !input.trim()
            }
            className="min-h-11 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
          >
            {isLoading
              ? "Processing..."
              : "ส่งให้มะลิ"}
          </button>
        </div>
      </form>
      </section>
    </div>
  );
}