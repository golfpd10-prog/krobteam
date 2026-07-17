"use client";

import type { FormEvent } from "react";
import { useMemo, useState } from "react";

type KnowledgeBaseOption = {
  id: number;
  tenantId: number;
  name: string;
  description: string | null;
  documentCount: number;
  chunkCount: number;
};

type Citation = {
  citationNumber: number;
  rank: number;
  chunkId: number;
  documentId: number;
  documentTitle: string;
  documentSource: string | null;
  documentType: string;
  chunkIndex: number;
  chunkText: string;
  hybridScore: number;
  vectorScore: number;
  textScore: number;
};

type CompanyBrainResponse = {
  sessionId: string;
  question: string;
  answer: string;
  tenant: {
    id: number;
    tenantId: string;
    tenantName: string;
  };
  knowledgeBaseId: number;
  topK: number;
  historyCount: number;
  resultCount: number;
  citations: Citation[];
  generation: {
    model: string | null;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
  processingTimeMs: number;
};

type ErrorResponse = {
  error?: string;
  message?: string;
};

type ChatMessage = {
  id: string;
  role: "owner" | "assistant";
  content: string;
  citations?: Citation[];
  processingTimeMs?: number;
  model?: string | null;
  totalTokens?: number | null;
};

type KnowledgeAssistantSearchProps = {
  knowledgeBases: KnowledgeBaseOption[];
};

const topKOptions = [3, 5, 8, 10, 15, 20];

function formatScore(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function createMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function KnowledgeAssistantSearch({
  knowledgeBases,
}: KnowledgeAssistantSearchProps) {
  const [knowledgeBaseId, setKnowledgeBaseId] =
    useState(
      knowledgeBases[0]
        ? String(knowledgeBases[0].id)
        : "",
    );

  const [question, setQuestion] = useState("");
  const [topK, setTopK] = useState("5");
  const [sessionId, setSessionId] =
    useState<string | null>(null);

  const [messages, setMessages] =
    useState<ChatMessage[]>([]);

  const [error, setError] =
    useState<string | null>(null);

  const [isLoading, setIsLoading] =
    useState(false);

  const selectedKnowledgeBase = useMemo(
    () =>
      knowledgeBases.find(
        (knowledgeBase) =>
          String(knowledgeBase.id) ===
          knowledgeBaseId,
      ) ?? null,
    [knowledgeBaseId, knowledgeBases],
  );

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const normalizedQuestion = question.trim();

    if (!normalizedQuestion) {
      setError("กรุณาพิมพ์คำถาม");
      return;
    }

    if (!selectedKnowledgeBase) {
      setError("กรุณาเลือก Knowledge Base");
      return;
    }

    const ownerMessage: ChatMessage = {
      id: createMessageId(),
      role: "owner",
      content: normalizedQuestion,
    };

    setMessages((currentMessages) => [
      ...currentMessages,
      ownerMessage,
    ]);

    setQuestion("");
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(
        "/api/company-brain/chat",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            question: normalizedQuestion,
            tenantId:
              selectedKnowledgeBase.tenantId,
            knowledgeBaseId:
              selectedKnowledgeBase.id,
            topK: Number(topK),
            sessionId,
          }),
        },
      );

      const responseBody =
        (await response.json()) as
          | CompanyBrainResponse
          | ErrorResponse;

      if (!response.ok) {
        const errorResponse =
          responseBody as ErrorResponse;

        throw new Error(
          errorResponse.message ||
            errorResponse.error ||
            "Company Brain failed",
        );
      }

      const companyBrainResponse =
        responseBody as CompanyBrainResponse;

      setSessionId(
        companyBrainResponse.sessionId,
      );

      const assistantMessage: ChatMessage = {
        id: createMessageId(),
        role: "assistant",
        content: companyBrainResponse.answer,
        citations:
          companyBrainResponse.citations,
        processingTimeMs:
          companyBrainResponse.processingTimeMs,
        model:
          companyBrainResponse.generation.model,
        totalTokens:
          companyBrainResponse.generation
            .totalTokens,
      };

      setMessages((currentMessages) => [
        ...currentMessages,
        assistantMessage,
      ]);
    } catch (caughtError) {
      setMessages((currentMessages) =>
        currentMessages.filter(
          (message) =>
            message.id !== ownerMessage.id,
        ),
      );

      setQuestion(normalizedQuestion);

      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างสร้างคำตอบ",
      );
    } finally {
      setIsLoading(false);
    }
  }

  function handleNewConversation() {
    setSessionId(null);
    setMessages([]);
    setQuestion("");
    setError(null);
  }

  function handleKnowledgeBaseChange(
    value: string,
  ) {
    setKnowledgeBaseId(value);
    setSessionId(null);
    setMessages([]);
    setQuestion("");
    setError(null);
  }

  if (knowledgeBases.length === 0) {
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <h2 className="text-lg font-bold text-amber-950">
          No Knowledge Base Available
        </h2>

        <p className="mt-2 text-sm text-amber-800">
          กรุณาสร้าง Knowledge Base และ Upload
          เอกสารก่อนใช้งาน
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-6 py-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-950">
                Company Brain v1
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                สนทนากับฐานความรู้ของบริษัทแบบต่อเนื่อง
              </p>
            </div>

            <button
              type="button"
              onClick={handleNewConversation}
              disabled={
                isLoading ||
                (messages.length === 0 &&
                  sessionId === null)
              }
              className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400"
            >
              New Conversation
            </button>
          </div>
        </div>

        <div className="grid gap-5 border-b border-slate-200 bg-slate-50 px-6 py-5 lg:grid-cols-[minmax(0,1fr)_180px]">
          <div>
            <label
              htmlFor="knowledge-base"
              className="block text-sm font-bold text-slate-800"
            >
              Knowledge Base
            </label>

            <select
              id="knowledge-base"
              value={knowledgeBaseId}
              onChange={(event) =>
                handleKnowledgeBaseChange(
                  event.target.value,
                )
              }
              disabled={isLoading}
              className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
            >
              {knowledgeBases.map(
                (knowledgeBase) => (
                  <option
                    key={knowledgeBase.id}
                    value={knowledgeBase.id}
                  >
                    {knowledgeBase.name}
                  </option>
                ),
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="top-k"
              className="block text-sm font-bold text-slate-800"
            >
              Top-K Context
            </label>

            <select
              id="top-k"
              value={topK}
              onChange={(event) =>
                setTopK(event.target.value)
              }
              disabled={isLoading}
              className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
            >
              {topKOptions.map((option) => (
                <option
                  key={option}
                  value={option}
                >
                  {option}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedKnowledgeBase ? (
          <div className="border-b border-slate-200 px-6 py-4">
            <div className="flex flex-wrap gap-2 text-xs font-bold text-slate-700">
              <span className="rounded-full bg-slate-100 px-3 py-1">
                {selectedKnowledgeBase.name}
              </span>

              <span className="rounded-full bg-slate-100 px-3 py-1">
                Tenant{" "}
                {selectedKnowledgeBase.tenantId}
              </span>

              <span className="rounded-full bg-slate-100 px-3 py-1">
                {selectedKnowledgeBase.documentCount}{" "}
                Documents
              </span>

              <span className="rounded-full bg-slate-100 px-3 py-1">
                {selectedKnowledgeBase.chunkCount}{" "}
                Chunks
              </span>

              {sessionId ? (
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-emerald-800">
                  Active Conversation
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="min-h-[420px] bg-slate-100 px-4 py-6 sm:px-6">
          {messages.length === 0 ? (
            <div className="flex min-h-[360px] items-center justify-center">
              <div className="max-w-lg text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-600 text-lg font-bold text-white">
                  CB
                </div>

                <h3 className="mt-4 text-lg font-bold text-slate-950">
                  Company Brain พร้อมใช้งาน
                </h3>

                <p className="mt-2 text-sm leading-6 text-slate-600">
                  ถามข้อมูลเกี่ยวกับบริษัท
                  และถามต่อจากบทสนทนาเดิมได้
                </p>

                <button
                  type="button"
                  onClick={() =>
                    setQuestion(
                      "Chief of Staff ของบริษัทชื่ออะไร?",
                    )
                  }
                  className="mt-5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
                >
                  ใช้คำถามตัวอย่าง
                </button>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl space-y-6">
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
                      "max-w-[90%] sm:max-w-[80%]",
                      message.role === "owner"
                        ? "rounded-2xl rounded-br-md bg-emerald-600 px-5 py-4 text-white"
                        : "rounded-2xl rounded-bl-md border border-slate-200 bg-white px-5 py-4 text-slate-900 shadow-sm",
                    ].join(" ")}
                  >
                    <p className="whitespace-pre-wrap text-sm leading-7">
                      {message.content}
                    </p>

                    {message.role ===
                      "assistant" &&
                    message.citations &&
                    message.citations.length > 0 ? (
                      <div className="mt-5 space-y-3 border-t border-slate-200 pt-4">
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

                                <div className="mt-4 flex flex-wrap gap-2 text-xs font-bold">
                                  <span className="rounded-lg bg-emerald-100 px-2.5 py-1.5 text-emerald-800">
                                    Hybrid{" "}
                                    {formatScore(
                                      citation.hybridScore,
                                    )}
                                  </span>

                                  <span className="rounded-lg bg-sky-100 px-2.5 py-1.5 text-sky-800">
                                    Vector{" "}
                                    {formatScore(
                                      citation.vectorScore,
                                    )}
                                  </span>

                                  <span className="rounded-lg bg-violet-100 px-2.5 py-1.5 text-violet-800">
                                    Text{" "}
                                    {formatScore(
                                      citation.textScore,
                                    )}
                                  </span>
                                </div>
                              </div>
                            </details>
                          ),
                        )}
                      </div>
                    ) : null}

                    {message.role ===
                    "assistant" ? (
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
                      Company Brain กำลังคิด...
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="border-t border-slate-200 bg-white p-4 sm:p-6"
        >
          <label
            htmlFor="assistant-question"
            className="sr-only"
          >
            Message
          </label>

          <textarea
            id="assistant-question"
            value={question}
            onChange={(event) =>
              setQuestion(event.target.value)
            }
            placeholder="พิมพ์คำถามถึง Company Brain..."
            rows={3}
            maxLength={4000}
            disabled={isLoading}
            className="w-full resize-y rounded-xl border border-slate-300 px-4 py-3 text-sm leading-6 text-slate-950 outline-none placeholder:text-slate-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
          />

          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              {error ? (
                <p
                  role="alert"
                  className="text-sm font-semibold text-red-700"
                >
                  {error}
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  {question.length}/4000
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={
                isLoading ||
                !question.trim()
              }
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
            >
              {isLoading
                ? "Thinking..."
                : "Send"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
