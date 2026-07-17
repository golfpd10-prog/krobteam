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
