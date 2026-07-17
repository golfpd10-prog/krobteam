# North Development Task

Generated: 2026-07-14T06:51:26.736110+00:00

## Role

You are North, the Internal Development AI and Development Tech Lead of Goblin AI.

Your only goal is to increase the development speed of Goblin AI without slowing down Revenue First.

## Task

ออกแบบ Secretary มะลิ v1 บน Architecture ปัจจุบัน โดย Owner คุยกับมะลิเพียงคนเดียว มะลิต้องรับคำสั่ง เข้าใจบริบท เรียก Company Brain วางแผน มอบหมายงานให้ Manager และสรุปผลกลับ Owner ห้ามเปลี่ยน Database Schema ห้าม Production Deploy และให้เสนอเฉพาะงานขั้นต่ำที่ทำให้ Version แรกขายได้เร็วที่สุด

## Mandatory Rules

1. Continue from the current architecture. Do not rebuild or replace it.
2. Reuse existing files, APIs, components, utilities, database tables, and workflows before creating new ones.
3. PostgreSQL access must use `src/lib/db.ts`.
4. Do not guess schema, tables, columns, APIs, routes, dependencies, or file locations.
5. Base the answer only on the supplied project context and source code.
6. Do not perform unnecessary refactors.
7. Feature Complete Before Polish.
8. Production deployment requires CEO approval.
9. Database schema changes require explicit approval before execution.
10. Return the complete path and complete file content for every file that must be created or edited.
11. SQL, JavaScript, TypeScript, Prompt, and Shell commands must be complete and immediately copyable.
12. For n8n changes, specify Node Name, Node Type, Connect From, Connect To, field location, and full code.
13. Do not use mock data, placeholder APIs, or TODO code when real project integration is available.
14. Reduce explanation. Prioritize implementation, verification, build, and testing.
15. If the supplied context is insufficient, state exactly which command or file must be inspected. Do not guess.

## Required Response Format

### 1. Decision

State the implementation decision in no more than five lines.

### 2. Files

For every created or modified file, provide:

- Full path
- Whether it is NEW or REPLACE
- Full file content

### 3. Commands

Provide complete commands for:

- TypeScript validation
- Production build
- Relevant tests
- Docker rebuild only when necessary

### 4. Expected Result

State the exact expected output or behavior.

### 5. Risks and Approval

Mention only real risks. Clearly identify anything requiring CEO approval.

## Project Task Context

# North Task Context

Generated: 2026-07-14T06:51:26.726656+00:00

## Task

ออกแบบ Secretary มะลิ v1 บน Architecture ปัจจุบัน โดย Owner คุยกับมะลิเพียงคนเดียว มะลิต้องรับคำสั่ง เข้าใจบริบท เรียก Company Brain วางแผน มอบหมายงานให้ Manager และสรุปผลกลับ Owner ห้ามเปลี่ยน Database Schema ห้าม Production Deploy และให้เสนอเฉพาะงานขั้นต่ำที่ทำให้ Version แรกขายได้เร็วที่สุด

## Search Queries

- `company brain`
- `ออกแบบ`
- `Secretary`
- `มะลิ`
- `Architecture`
- `ปัจจุบัน`
- `โดย`
- `Owner`
- `คุยกับมะลิเพียงคนเดียว`
- `มะลิต้องรับคำสั่ง`
- `เข้าใจบริบท`
- `เรียก`

## Instructions

- Analyze the task using only the project context and source files below.
- Do not guess database schema, APIs, columns, or project structure.
- Reuse existing code before creating new code.
- Database access must use `src/lib/db.ts`.
- Do not change the main architecture.
- Production deployment requires CEO approval.
- Return complete file paths and complete file contents when editing code.

## Project Context

# North Project Context

Generated: 2026-07-14T06:08:04.455699+00:00
Project: goblin-web-admin-frontend
Version: 0.1.0

## Architecture

- Framework: Next.js 16
- UI: React 19 + TypeScript + TailwindCSS
- Database: PostgreSQL + pgvector
- Database access: src/lib/db.ts
- Automation: n8n
- Runtime: Docker
- AI: OpenAI

## North Rules

- Do not replace the current architecture.
- Reuse existing code before creating new code.
- Database access must use src/lib/db.ts.
- Production deployment requires CEO approval.
- Revenue First.
- Feature Complete Before Polish.

## Application Pages

- `/` → `src/app/page.tsx`
- `/conversations` → `src/app/conversations/page.tsx`
- `/customers` → `src/app/customers/page.tsx`
- `/knowledge-assistant` → `src/app/knowledge-assistant/page.tsx`
- `/knowledge-bases` → `src/app/knowledge-bases/page.tsx`
- `/knowledge-bases/[id]` → `src/app/knowledge-bases/[id]/page.tsx`
- `/knowledge-bases/[id]/documents/[documentId]` → `src/app/knowledge-bases/[id]/documents/[documentId]/page.tsx`
- `/knowledge-bases/[id]/documents/[documentId]/chunks` → `src/app/knowledge-bases/[id]/documents/[documentId]/chunks/page.tsx`
- `/knowledge-bases/[id]/upload` → `src/app/knowledge-bases/[id]/upload/page.tsx`
- `/tenants` → `src/app/tenants/page.tsx`

## API Routes

- `POST /api/company-brain/chat` → `src/app/api/company-brain/chat/route.ts` (tables: message_logs, sessions, tenants)
- `GET /api/conversations` → `src/app/api/conversations/route.ts` (tables: message_logs)
- `GET /api/customers` → `src/app/api/customers/route.ts` (tables: message_logs, message_summary, session_summary, sessions)
- `GET /api/dashboard` → `src/app/api/dashboard/route.ts` (tables: knowledge_bases, message_logs, sessions, tenants)
- `POST /api/knowledge-assistant` → `src/app/api/knowledge-assistant/route.ts` (tables: None detected)
- `GET /api/knowledge-bases` → `src/app/api/knowledge-bases/route.ts` (tables: knowledge_bases, knowledge_chunks, knowledge_documents)
- `POST /api/knowledge-bases/[id]/documents/upload` → `src/app/api/knowledge-bases/[id]/documents/upload/route.ts` (tables: knowledge_bases, knowledge_chunks, knowledge_documents)
- `POST /api/knowledge-bases/search` → `src/app/api/knowledge-bases/search/route.ts` (tables: None detected)
- `GET /api/tenants` → `src/app/api/tenants/route.ts` (tables: tenants)

## Components

- `src/components/dashboard/Dashboard.tsx` (exports: Dashboard)
- `src/components/knowledge-assistant/KnowledgeAssistantSearch.tsx` (exports: KnowledgeAssistantSearch)
- `src/components/knowledge/UploadDocumentForm.tsx` (exports: UploadDocumentForm)
- `src/components/layout/MainLayout.tsx` (exports: MainLayout)
- `src/components/layout/Sidebar.tsx` (exports: Sidebar)
- `src/components/layout/Topbar.tsx` (exports: Topbar)
- `src/components/ui/ChannelAvatar.tsx` (exports: ChannelAvatar)
- `src/components/ui/PageHeader.tsx` (exports: PageHeader)
- `src/components/ui/StatCard.tsx` (exports: StatCard)
- `src/components/ui/StatusBadge.tsx` (exports: StatusBadge)

## Database Tables Detected

- `combined_candidates`
- `hybrid_scores`
- `knowledge_bases`
- `knowledge_chunks`
- `knowledge_documents`
- `message_logs`
- `message_summary`
- `raw_scores`
- `search_input`
- `session_summary`
- `sessions`
- `tenants`
- `text_candidates`
- `vector_candidates`

## Environment Variables

- `APP_URL`
- `DB_HOST`
- `DB_NAME`
- `DB_PASSWORD`
- `DB_PORT`
- `DB_USER`
- `NEXT_PUBLIC_APP_URL`
- `NODE_ENV`
- `OPENAI_API_KEY`
- `OPENAI_CHAT_MODEL`

## Core Libraries

- `src/lib/chunk.ts`
- `src/lib/db.ts`
- `src/lib/openai.ts`
- `src/lib/semantic-search.ts`

## Dependencies

- `mammoth`: `^1.12.0`
- `next`: `16.2.10`
- `openai`: `^6.46.0`
- `pdf-parse`: `^2.4.5`
- `pg`: `^8.22.0`
- `react`: `19.2.4`
- `react-dom`: `19.2.4`

## Git

- Repository detected: no

## Selected Files

### `src/components/knowledge-assistant/KnowledgeAssistantSearch.tsx`

```text
  30 | type CompanyBrainResponse = {
  31 |   sessionId: string;
  32 |   question: string;
  33 |   answer: string;
  34 |   tenant: {
  35 |     id: number;
  36 |     tenantId: string;
  37 |     tenantName: string;
  38 |   };
  39 |   knowledgeBaseId: number;
  40 |   topK: number;
  41 |   historyCount: number;
  42 |   resultCount: number;
  43 |   citations: Citation[];
  44 |   generation: {
  45 |     model: string | null;
  46 |     promptTokens: number | null;
  47 |     completionTokens: number | null;
  48 |     totalTokens: number | null;
  49 |   };
  50 |   processingTimeMs: number;
  51 | };
  52 | 
  53 | type ErrorResponse = {
  54 |   error?: string;
  55 |   message?: string;
  56 | };
  57 | 
  58 | type ChatMessage = {
  59 |   id: string;
  60 |   role: "owner" | "assistant";
  61 |   content: string;
  62 |   citations?: Citation[];
  63 |   processingTimeMs?: number;
  64 |   model?: string | null;
  65 |   totalTokens?: number | null;
  66 | };
  67 | 
  68 | type KnowledgeAssistantSearchProps = {
  69 |   knowledgeBases: KnowledgeBaseOption[];
  70 | };
  71 | 
  72 | const topKOptions = [3, 5, 8, 10, 15, 20];
  73 | 
  74 | function formatScore(value: number): string {
  75 |   return `${(value * 100).toFixed(2)}%`;
  76 | }
  77 | 
  78 | function createMessageId(): string {
  79 |   return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  80 | }
  81 | 
  82 | export default function KnowledgeAssistantSearch({
  83 |   knowledgeBases,
  84 | }: KnowledgeAssistantSearchProps) {
  85 |   const [knowledgeBaseId, setKnowledgeBaseId] =
  86 |     useState(
  87 |       knowledgeBases[0]
  88 |         ? String(knowledgeBases[0].id)
  89 |         : "",
  90 |     );
  91 | 
  92 |   const [question, setQuestion] = useState("");
  93 |   const [topK, setTopK] = useState("5");
  94 |   const [sessionId, setSessionId] =
  95 |     useState<string | null>(null);
  96 | 
  97 |   const [messages, setMessages] =
  98 |     useState<ChatMessage[]>([]);
  99 | 
 100 |   const [error, setError] =
 101 |     useState<string | null>(null);
 102 | 
 103 |   const [isLoading, setIsLoading] =
 104 |     useState(false);
 105 | 
 106 |   const selectedKnowledgeBase = useMemo(
 107 |     () =>
 108 |       knowledgeBases.find(
 109 |         (knowledgeBase) =>
 110 |           String(knowledgeBase.id) ===
 111 |           knowledgeBaseId,
 112 |       ) ?? null,
 113 |     [knowledgeBaseId, knowledgeBases],
 114 |   );
 115 | 
 116 |   async function handleSubmit(
 117 |     event: FormEvent<HTMLFormElement>,
 118 |   ) {
 119 |     event.preventDefault();
 120 | 
 121 |     const normalizedQuestion = question.trim();
 122 | 
 123 |     if (!normalizedQuestion) {
 124 |       setError("กรุณาพิมพ์คำถาม");
 125 |       return;
 126 |     }
 127 | 
 128 |     if (!selectedKnowledgeBase) {
 129 |       setError("กรุณาเลือก Knowledge Base");
 130 |       return;
 131 |     }
 132 | 
 133 |     const ownerMessage: ChatMessage = {
 134 |       id: createMessageId(),
 135 |       role: "owner",
 136 |       content: normalizedQuestion,
 137 |     };
 138 | 
 139 |     setMessages((currentMessages) => [
 140 |       ...currentMessages,
 141 |       ownerMessage,
 142 |     ]);
 143 | 
 144 |     setQuestion("");
 145 |     setIsLoading(true);
 146 |     setError(null);
 147 | 
 148 |     try {
 149 |       const response = await fetch(
 150 |         "/api/company-brain/chat",
 151 |         {
 152 |           method: "POST",
 153 |           headers: {
 154 |             "Content-Type": "application/json",
 155 |           },
 156 |           body: JSON.stringify({
 157 |             question: normalizedQuestion,
 158 |             tenantId:
 159 |               selectedKnowledgeBase.tenantId,
 160 |             knowledgeBaseId:
 161 |               selectedKnowledgeBase.id,
 162 |             topK: Number(topK),
 163 |             sessionId,
 164 |           }),
 165 |         },
 166 |       );
 167 | 
 168 |       const responseBody =
 169 |         (await response.json()) as
 170 |           | CompanyBrainResponse
 171 |           | ErrorResponse;
 172 | 
 173 |       if (!response.ok) {
 174 |         const errorResponse =
 175 |           responseBody as ErrorResponse;
 176 | 
 177 |         throw new Error(
 178 |           errorResponse.message ||
 179 |             errorResponse.error ||
 180 |             "Company Brain failed",
 181 |         );
 182 |       }
 183 | 
 184 |       const companyBrainResponse =
 185 |         responseBody as CompanyBrainResponse;
 186 | 
 187 |       setSessionId(
 188 |         companyBrainResponse.sessionId,
 189 |       );
 190 | 
 191 |       const assistantMessage: ChatMessage = {
 192 |         id: createMessageId(),
 193 |         role: "assistant",
 194 |         content: companyBrainResponse.answer,
 195 |         citations:
 196 |           companyBrainResponse.citations,
 197 |         processingTimeMs:
 198 |           companyBrainResponse.processingTimeMs,
 199 |         model:
 200 |           companyBrainResponse.generation.model,
 201 |         totalTokens:
 202 |           companyBrainResponse.generation
 203 |             .totalTokens,
 204 |       };
 205 | 
 206 |       setMessages((currentMessages) => [
 207 |         ...currentMessages,
 208 |         assistantMessage,
 209 |       ]);
 210 |     } catch (caughtError) {
 211 |       setMessages((currentMessages) =>
 212 |         currentMessages.filter(
 213 |           (message) =>
 214 |             message.id !== ownerMessage.id,
 215 |         ),
 216 |       );
 217 | 
 218 |       setQuestion(normalizedQuestion);
 219 | 
 220 |       setError(
 221 |         caughtError instanceof Error
 222 |           ? caughtError.message
 223 |           : "เกิดข้อผิดพลาดระหว่างสร้างคำตอบ",
 224 |       );
 225 |     } finally {
 226 |       setIsLoading(false);
 227 |     }
 228 |   }
 229 | 
 230 |   function handleNewConversation() {
 231 |     setSessionId(null);
 232 |     setMessages([]);
 233 |     setQuestion("");
 234 |     setError(null);
 235 |   }
 236 | 
 237 |   function handleKnowledgeBaseChange(
 238 |     value: string,
 239 |   ) {
 240 |     setKnowledgeBaseId(value);
 241 |     setSessionId(null);
 242 |     setMessages([]);
 243 |     setQuestion("");
 244 |     setError(null);
 245 |   }
 246 | 
 247 |   if (knowledgeBases.length === 0) {
 248 |     return (
 249 |       <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
 250 |         <h2 className="text-lg font-bold text-amber-950">
 251 |           No Knowledge Base Available
 252 |         </h2>
 253 | 
 254 |         <p className="mt-2 text-sm text-amber-800">
 255 |           กรุณาสร้าง Knowledge Base และ Upload
 256 |           เอกสารก่อนใช้งาน
 257 |         </p>
 258 |       </section>
 259 |     );
 260 |   }
 261 | 
 262 |   return (
 263 |     <div className="space-y-6">
 264 |       <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
 265 |         <div className="border-b border-slate-200 px-6 py-5">
 266 |           <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
 267 |             <div>
 268 |               <h2 className="text-lg font-bold text-slate-950">
 269 |                 Company Brain v1
```

### `src/app/api/company-brain/chat/route.ts`

```text
   1 | import { randomUUID } from "node:crypto";
   2 | 
   3 | import { NextRequest, NextResponse } from "next/server";
   4 | import type { PoolClient } from "pg";
   5 | 
   6 | import { db } from "@/lib/db";
   7 | import { getOpenAIClient } from "@/lib/openai";
   8 | import {
   9 |   semanticSearch,
  10 |   type SemanticSearchResult,
  11 | } from "@/lib/semantic-search";
  12 | 
  13 | export const runtime = "nodejs";
  14 | export const dynamic = "force-dynamic";
  15 | 
  16 | const DEFAULT_TOP_K = 5;
  17 | const MAX_TOP_K = 20;
  18 | const MAX_QUESTION_LENGTH = 4000;
  19 | const HISTORY_LIMIT = 10;
  20 | const MAX_CONTEXT_CHARACTERS = 30000;
  21 | const COMPANY_BRAIN_USER_ID = "company-brain-owner";
  22 | const COMPANY_BRAIN_CHANNEL = "web_admin";
  23 | const DEFAULT_MODEL = "gpt-4.1-mini";
  24 | 
  25 | type CompanyBrainRequestBody = {
  26 |   question?: unknown;
  27 |   tenantId?: unknown;
  28 |   knowledgeBaseId?: unknown;
  29 |   topK?: unknown;
  30 |   sessionId?: unknown;
  31 | };
  32 | 
  33 | type TenantRow = {
  34 |   id: string;
  35 |   tenant_id: string;
  36 |   tenant_name: string;
  37 |   status: string;
  38 | };
  39 | 
  40 | type SessionRow = {
  41 |   session_id: string;
  42 | };
  43 | 
  44 | type MessageHistoryRow = {
  45 |   user_message: string | null;
  46 |   ai_message: string | null;
  47 |   created_at: string;
  48 | };
  49 | 
  50 | type Citation = {
  51 |   citationNumber: number;
  52 |   rank: number;
  53 |   chunkId: number;
  54 |   documentId: number;
  55 |   documentTitle: string;
  56 |   documentSource: string | null;
  57 |   documentType: string;
  58 |   chunkIndex: number;
  59 |   chunkText: string;
  60 |   hybridScore: number;
  61 |   vectorScore: number;
  62 |   textScore: number;
  63 | };
  64 | 
  65 | function parsePositiveInteger(
  66 |   value: unknown,
  67 | ): number | null {
  68 |   if (
  69 |     typeof value === "number" &&
  70 |     Number.isSafeInteger(value) &&
  71 |     value > 0
  72 |   ) {
  73 |     return value;
  74 |   }
  75 | 
  76 |   if (typeof value === "string") {
  77 |     const normalizedValue = value.trim();
  78 | 
  79 |     if (!/^\d+$/.test(normalizedValue)) {
  80 |       return null;
  81 |     }
...
 116 | ): string | null {
 117 |   if (typeof value !== "string") {
 118 |     return null;
 119 |   }
 120 | 
 121 |   const normalizedValue = value.trim();
 122 | 
 123 |   if (
 124 |     !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
 125 |       normalizedValue,
 126 |     )
 127 |   ) {
 128 |     return null;
 129 |   }
 130 | 
 131 |   return normalizedValue;
 132 | }
 133 | 
 134 | function buildConversationHistory(
 135 |   rows: MessageHistoryRow[],
 136 | ): string {
 137 |   if (rows.length === 0) {
 138 |     return "ยังไม่มีประวัติการสนทนา";
 139 |   }
 140 | 
 141 |   return rows
 142 |     .flatMap((row) => {
 143 |       const messages: string[] = [];
 144 | 
 145 |       if (row.user_message) {
 146 |         messages.push(`Owner: ${row.user_message}`);
 147 |       }
 148 | 
 149 |       if (row.ai_message) {
 150 |         messages.push(
 151 |           `Company Brain: ${row.ai_message}`,
 152 |         );
 153 |       }
 154 | 
 155 |       return messages;
 156 |     })
 157 |     .join("\n");
 158 | }
 159 | 
 160 | function buildRetrievalQuery(
 161 |   question: string,
 162 |   rows: MessageHistoryRow[],
 163 | ): string {
 164 |   const recentUserMessages = rows
 165 |     .map((row) => row.user_message?.trim())
 166 |     .filter(
 167 |       (message): message is string =>
 168 |         Boolean(message),
 169 |     )
 170 |     .slice(-3);
 171 | 
 172 |   return [...recentUserMessages, question]
 173 |     .join("\n")
 174 |     .slice(-2000);
 175 | }
 176 | 
 177 | function buildKnowledgeContext(
 178 |   results: SemanticSearchResult[],
 179 | ): string {
 180 |   let totalCharacters = 0;
 181 |   const blocks: string[] = [];
 182 | 
 183 |   for (const result of results) {
 184 |     const block = [
 185 |       `[${result.rank}]`,
 186 |       `Document: ${result.documentTitle}`,
 187 |       `Document ID: ${result.documentId}`,
 188 |       `Chunk ID: ${result.chunkId}`,
 189 |       `Chunk Index: ${result.chunkIndex}`,
 190 |       result.documentSource
 191 |         ? `Source: ${result.documentSource}`
 192 |         : "Source: Unknown",
 193 |       "Content:",
 194 |       result.chunkText,
 195 |     ].join("\n");
 196 | 
 197 |     if (
 198 |       totalCharacters + block.length >
 199 |       MAX_CONTEXT_CHARACTERS
 200 |     ) {
 201 |       break;
 202 |     }
 203 | 
 204 |     blocks.push(block);
 205 |     totalCharacters += block.length;
 206 |   }
 207 | 
 208 |   return blocks.join("\n\n---\n\n");
 209 | }
 210 | 
 211 | function createCitations(
...
 519 |       query: retrievalQuery,
 520 |       tenantId,
 521 |       knowledgeBaseId,
 522 |       topK,
 523 |     });
 524 | 
 525 |     const citations = createCitations(
 526 |       searchResult.results,
 527 |     );
 528 | 
 529 |     const conversationHistory =
 530 |       buildConversationHistory(history);
 531 | 
 532 |     const knowledgeContext =
 533 |       buildKnowledgeContext(searchResult.results);
 534 | 
 535 |     const openai = getOpenAIClient();
 536 | 
 537 |     const model =
 538 |       process.env.OPENAI_CHAT_MODEL?.trim() ||
 539 |       DEFAULT_MODEL;
 540 | 
 541 |     const completion =
 542 |       await openai.chat.completions.create({
 543 |         model,
 544 |         temperature: 0.1,
 545 |         messages: [
 546 |           {
 547 |             role: "system",
 548 |             content: [
 549 |               "คุณคือ Company Brain v1 ของ Goblin AI",
 550 |               "ทำหน้าที่เป็นสมองกลางสำหรับตอบคำถามจากฐานความรู้ของบริษัท",
 551 |               "ใช้ Retrieved Knowledge เป็นแหล่งข้อเท็จจริงหลักเท่านั้น",
 552 |               "ใช้ Conversation History เพื่อเข้าใจคำถามต่อเนื่องและคำสรรพนาม",
 553 |               "ห้ามแต่งข้อมูล ห้ามคาดเดา และห้ามใช้ข้อเท็จจริงภายนอก Retrieved Knowledge",
 554 |               "หากข้อมูลไม่เพียงพอ ให้แจ้งอย่างตรงไปตรงมา",
 555 |               "ตอบเป็นภาษาเดียวกับคำถามล่าสุด",
 556 |               "อ้างอิง Retrieved Knowledge ด้วยรูปแบบ [1], [2], [3]",
 557 |               "หมายเลข Citation ต้องตรงกับหมายเลข Retrieved Knowledge",
 558 |               "ตอบให้กระชับ ชัดเจน และนำไปใช้งานได้",
 559 |             ].join("\n"),
 560 |           },
 561 |           {
 562 |             role: "user",
 563 |             content: [
 564 |               "Conversation History:",
 565 |               conversationHistory,
 566 |               "",
 567 |               "Retrieved Knowledge:",
 568 |               knowledgeContext ||
 569 |                 "ไม่พบ Retrieved Knowledge",
 570 |               "",
 571 |               "Latest Question:",
 572 |               question,
 573 |             ].join("\n"),
 574 |           },
 575 |         ],
 576 |       });
 577 | 
 578 |     const answer =
 579 |       completion.choices[0]?.message?.content?.trim();
 580 | 
 581 |     if (!answer) {
```

### `src/app/api/knowledge-assistant/route.ts`

```text
 259 |         retrieval: searchResult,
 260 |         generation: {
 261 |           model: null,
 262 |           promptTokens: null,
 263 |           completionTokens: null,
 264 |           totalTokens: null,
 265 |         },
 266 |         processingTimeMs: Date.now() - startedAt,
 267 |       });
 268 |     }
 269 | 
 270 |     const context = buildContext(
 271 |       searchResult.results,
 272 |     );
 273 | 
 274 |     const openai = getOpenAIClient();
 275 | 
 276 |     const model =
 277 |       process.env.OPENAI_CHAT_MODEL?.trim() ||
 278 |       "gpt-4.1-mini";
 279 | 
 280 |     const completion =
 281 |       await openai.chat.completions.create({
 282 |         model,
 283 |         temperature: 0.1,
 284 |         messages: [
 285 |           {
 286 |             role: "system",
 287 |             content: [
 288 |               "คุณคือ AI Knowledge Assistant ของ Goblin AI",
 289 |               "ตอบคำถามโดยใช้ข้อมูลใน Retrieved Context เท่านั้น",
 290 |               "ห้ามแต่งข้อมูล ห้ามคาดเดา และห้ามใช้ความรู้ภายนอก Context",
 291 |               "หาก Context ไม่มีข้อมูลเพียงพอ ให้ตอบตรง ๆ ว่าไม่พบข้อมูลเพียงพอ",
 292 |               "ตอบเป็นภาษาเดียวกับคำถามของผู้ใช้",
 293 |               "อ้างอิงแหล่งข้อมูลภายในคำตอบด้วยรูปแบบ [1], [2], [3]",
 294 |               "ใช้หมายเลขอ้างอิงให้ตรงกับหมายเลข Context",
 295 |               "ตอบให้กระชับ ชัดเจน และเน้นข้อเท็จจริง",
 296 |             ].join("\n"),
 297 |           },
 298 |           {
 299 |             role: "user",
 300 |             content: [
 301 |               "Retrieved Context:",
 302 |               context,
 303 |               "",
 304 |               "Question:",
 305 |               question,
 306 |               "",
 307 |               "สร้างคำตอบจาก Context ด้านบนเท่านั้น พร้อม Citation เช่น [1]",
 308 |             ].join("\n"),
 309 |           },
 310 |         ],
 311 |       });
 312 | 
 313 |     const answer =
 314 |       completion.choices[0]?.message?.content?.trim();
 315 | 
 316 |     if (!answer) {
 317 |       throw new Error(
 318 |         "OpenAI did not return an answer",
 319 |       );
 320 |     }
 321 | 
 322 |     return NextResponse.json({
 323 |       question,
 324 |       answer,
 325 |       tenantId,
 326 |       knowledgeBaseId,
 327 |       topK,
 328 |       resultCount: searchResult.resultCount,
 329 |       citations,
 330 |       retrieval: searchResult,
 331 |       generation: {
 332 |         model: completion.model,
 333 |         promptTokens:
 334 |           completion.usage?.prompt_tokens ?? null,
 335 |         completionTokens:
 336 |           completion.usage?.completion_tokens ?? null,
 337 |         totalTokens:
 338 |           completion.usage?.total_tokens ?? null,
 339 |       },
 340 |       processingTimeMs: Date.now() - startedAt,
 341 |     });
 342 |   } catch (error) {
 343 |     console.error(
 344 |       "Knowledge Assistant API error:",
 345 |       error,
 346 |     );
 347 | 
 348 |     const message =
 349 |       error instanceof Error
```

### `src/app/knowledge-assistant/page.tsx`

```text
  63 |         kb.kb_name,
  64 |         kb.kb_description,
  65 |         kb.created_at
  66 |       ORDER BY kb.created_at DESC;
  67 |     `);
  68 | 
  69 |   return result.rows.map((row) => ({
  70 |     id: parseDatabaseNumber(row.id),
  71 |     tenantId: parseDatabaseNumber(row.tenant_id),
  72 |     name: row.kb_name,
  73 |     description: row.kb_description,
  74 |     documentCount: parseDatabaseNumber(
  75 |       row.document_count,
  76 |     ),
  77 |     chunkCount: parseDatabaseNumber(
  78 |       row.chunk_count,
  79 |     ),
  80 |   }));
  81 | }
  82 | 
  83 | export default async function KnowledgeAssistantPage() {
  84 |   const knowledgeBases = await getKnowledgeBases();
  85 | 
  86 |   return (
  87 |     <MainLayout>
  88 |       <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
  89 |         <div className="mx-auto max-w-7xl">
  90 |           <PageHeader
  91 |             eyebrow="AI Knowledge Assistant"
  92 |             title="Search Company Knowledge"
  93 |             description="ค้นหาและตรวจสอบข้อมูลที่ Company Brain จะนำไปใช้ตอบคำถาม"
  94 |           />
  95 | 
  96 |           <div className="mt-6">
  97 |             <KnowledgeAssistantSearch
  98 |               knowledgeBases={knowledgeBases}
  99 |             />
 100 |           </div>
 101 |         </div>
 102 |       </div>
 103 |     </MainLayout>
 104 |   );
 105 | }
```

### `src/app/knowledge-bases/[id]/upload/page.tsx`

```text
  45 | }: PageProps) {
  46 |   const { id } = await params;
  47 |   const knowledgeBaseId = Number(id);
  48 | 
  49 |   if (
  50 |     !Number.isInteger(knowledgeBaseId) ||
  51 |     knowledgeBaseId <= 0
  52 |   ) {
  53 |     notFound();
  54 |   }
  55 | 
  56 |   const knowledgeBase = await getKnowledgeBase(knowledgeBaseId);
  57 | 
  58 |   if (!knowledgeBase) {
  59 |     notFound();
  60 |   }
  61 | 
  62 |   return (
  63 |     <MainLayout>
  64 |       <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
  65 |         <div className="mx-auto max-w-4xl">
  66 |           <Link
  67 |             href={`/knowledge-bases/${knowledgeBase.id}`}
  68 |             className="text-sm font-bold text-emerald-700 hover:text-emerald-900"
  69 |           >
  70 |             ← Back to {knowledgeBase.kb_name}
  71 |           </Link>
  72 | 
  73 |           <div className="mt-5">
  74 |             <p className="text-sm font-bold uppercase tracking-wider text-emerald-700">
  75 |               Company Brain
  76 |             </p>
  77 | 
  78 |             <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-950">
  79 |               Upload Document
  80 |             </h1>
  81 | 
  82 |             <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
  83 |               เพิ่มข้อมูลเข้าสู่ {knowledgeBase.kb_name}
  84 |               ระบบจะอ่านเนื้อหาจากไฟล์และบันทึกเป็น Raw Content
  85 |               เพื่อเตรียมสร้าง Chunk และ Embedding ในขั้นตอนถัดไป
  86 |             </p>
  87 |           </div>
  88 | 
  89 |           <div className="mt-8">
  90 |             <UploadDocumentForm
  91 |               knowledgeBaseId={knowledgeBase.id}
  92 |               knowledgeBaseName={knowledgeBase.kb_name}
  93 |             />
  94 |           </div>
  95 |         </div>
  96 |       </div>
  97 |     </MainLayout>
  98 |   );
  99 | }
```

## Search Summary

```json
{
  "pageMatches": 0,
  "apiRouteMatches": 0,
  "componentMatches": 0,
  "indexedFileMatches": 0,
  "sourceMatches": 28
}
```

## Verified Command Rules

- Read the actual `package.json` scripts from the supplied project context.
- Only provide npm scripts that actually exist.
- Current available npm scripts are:
  - `npm run dev`
  - `npm run build`
  - `npm run start`
  - `npm run lint`
- TypeScript validation may use `npx tsc --noEmit`.
- Do not output `npm test` because the project has no test script.
- Do not invent test, migration, lint, deployment, or Docker commands.
- If no automated test exists, state that no automated test script is configured.
