# UI Map

## Primary navigation
- `Dashboard` → `/`
- `Secretary Mali` → `/secretary-mali`
- `Tasks` → `/tasks`
- `Marketing` → `/marketing`
- `Approvals` → `/approvals`
- `Tenants` → `/tenants`
- `Customers` → `/customers`
- `Conversations` → `/conversations`
- `Knowledge Base` → `/knowledge-bases`
- `Knowledge Assistant` → `/knowledge-assistant`

## Main pages
- `/` — Dashboard page, displays counts and quick action links.
- `/secretary-mali` — Secretary Mali chat workspace.
- `/tasks` — tasks list and task detail pages.
- `/marketing` — marketing workspace.
- `/approvals` — approvals list.
- `/tenants` — tenant administration.
- `/customers` — customer list.
- `/conversations` — conversation review.
- `/knowledge-bases` — knowledge base listing and document management.
- `/knowledge-assistant` — knowledge search tool.

## Key UI components
- `src/components/layout/MainLayout.tsx` — application shell.
- `src/components/layout/Sidebar.tsx` — left-hand navigation.
- `src/components/layout/Topbar.tsx` — global app bar.
- `src/components/dashboard/Dashboard.tsx` — admin dashboard panel.
- `src/components/secretary-mali/SecretaryMaliChat.tsx` — chat UI for Secretary Mali.
- `src/components/knowledge-assistant/KnowledgeAssistantSearch.tsx` — knowledge assistant UI.
- `src/components/tasks/TaskDraftPanel.tsx` — task creation from chat.
- `src/components/tasks/TaskStatusCard.tsx` — task status summary.
- `src/components/knowledge-base/KnowledgeBaseManager.tsx` — knowledge base management UI.
- `src/components/company/CompanyInfoForm.tsx` — company metadata form.

## UI behavior notes
- Navigation is client-side using Next.js `Link` components.
- Some pages use server-side data fetches directly from `src/lib/db.ts` in page components.
- Owner-facing chat components call internal API routes via `fetch` from client components.
- The app uses Tailwind CSS classes and custom layout patterns for all UI.

## Known UI gaps
- The Owner-facing chat UI and Knowledge Assistant are separate, creating potential confusion.
- Some admin flows still rely on low-level `fetch` in components rather than reusable hooks.
- No clear mobile-specific UI structure is visible from the inspected components.
