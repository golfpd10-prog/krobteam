# Feature Map

## Main features
- Dashboard overview (`/`, `GET /api/dashboard`).
- Secretary Mali conversational assistant (`/secretary-mali`, `POST /api/secretary-mali/chat`).
- Knowledge Assistant search tool (`/knowledge-assistant`, `POST /api/company-brain/chat`).
- Knowledge base CRUD and ingestion (`/knowledge-bases`, `GET /api/knowledge-bases`, `POST /api/knowledge-bases/[id]/documents/upload`).
- Task management (`/tasks`, `POST /api/tasks`, task detail pages).
- Approvals (`/approvals`, `/api/approvals`).
- Tenant administration (`/tenants`, `GET /api/tenants`).
- Customer list and import (`/customers`, `GET /api/customers`, `POST /api/app/customers/import`).
- Publishing integrations for Facebook and studio assets (`/app/publishing`, `/api/app/publishing/facebook/*`, `/api/app/studio/*`).
- Marketplace/product administration endpoints under `api/app/marketplace/*`.

## UI feature map
- `src/components/layout/Sidebar.tsx`: primary navigation between Dashboard, Secretary Mali, Tasks, Marketing, Approvals, Tenants, Customers, Conversations, Knowledge Base, Knowledge Assistant.
- `src/components/secretary-mali/SecretaryMaliChat.tsx`: chat interface with quick replies, citations, task draft actions, and workflow details.
- `src/components/knowledge-assistant/KnowledgeAssistantSearch.tsx`: knowledge base query UI.
- `src/components/dashboard/Dashboard.tsx`: admin dashboard metrics and quick actions.

## AI and workflow features
- Semantic retrieval: `src/lib/semantic-search.ts`.
- LLM chat completion: `src/lib/provider-router.ts`, `src/lib/openai.ts`.
- Department routing: `src/lib/department-router.ts`.
- Task creation from Secretary Mali task requests.
- Manager assignment and task status changes.

## Auth and tenant features
- Email/password login and session cookies: `src/app/api/auth/login/route.ts`, `src/lib/auth-session.ts`.
- Session validation and tenant scoping for Owner/admin roles.
- Tenant-specific data access patterns in routes.

## Secondary features
- Customer CSV import: `src/app/api/app/customers/import/route.ts`.
- Billing/top-up slip verification: `src/app/api/app/billing/topup/verify-slip/route.ts`.
- Studio content management and asset upload.
- Marketplace shop/products/orders management.

## Documented but incomplete features
- Department/team schema and employee capabilities.
- Worker role, content strategist/writer workflow, Manager Review completeness.
- Company memory and employee memory subsystems.
- provider_config and per-tenant provider overrides beyond OpenAI.
