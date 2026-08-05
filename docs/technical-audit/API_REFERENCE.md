# API Reference

## Conversational endpoints
- `POST /api/secretary-mali/chat`
  - Owner-facing chat endpoint.
  - Accepts: `{ question, tenantId, knowledgeBaseId, topK, sessionId }`.
  - Uses: session lookup/creation, message history, semantic search, Secretary Mali structured response, Department Router for `task_request`.
  - Returns: structured `answer`, `intent`, `suggestedManager`, `suggestedAction`, `requiresApproval`, `summary`, `quickReplies`, `citations`, `taskCreated`, `generation`, `processingTimeMs`.
- `POST /api/company-brain/chat`
  - Knowledge Assistant chat/search endpoint.
  - Accepts: `{ question, tenantId, knowledgeBaseId, topK, sessionId }`.
  - Uses: semantic search and LLM completion.
  - Returns: `answer`, `citations`, `sessionId`, `generation`, `processingTimeMs`.
- `POST /api/knowledge-assistant`
  - Admin-facing RAG diagnostic interface.
  - Accepts: `{ question, tenantId, knowledgeBaseId, topK }`.
  - Returns: `answer`, `citations`, `retrieval`, `generation`.

## Knowledge base endpoints
- `GET /api/knowledge-bases`
  - Lists knowledge bases with metadata and counts.
- `POST /api/knowledge-bases/[id]/documents/upload`
  - Uploads documents to a knowledge base.
- `POST /api/knowledge-bases/search`
  - Performs semantic search over knowledge bases.
- `GET /api/knowledge-bases/[id]/documents`
  - Lists documents for a knowledge base.
- `GET /api/knowledge-bases/[id]/documents/[documentId]`
  - Retrieves an individual document.

## Task and approval endpoints
- `POST /api/tasks`
  - Creates a task.
  - Accepts: `{ tenantId, title, description?, managerId?, source? }`.
- `GET /api/tasks/[id]`
  - Retrieves task details.
- `PATCH /api/tasks/[id]/assign`
  - Assigns a task to a manager.
- `PATCH /api/tasks/[id]/status`
  - Updates task status.
- `GET /api/approvals`
  - Lists approvals, scoped to tenant via `resolveAuthorizedTenantId()`.
- `POST /api/approvals/[id]/approve`
  - Approves a pending approval.
- `POST /api/approvals/[id]/reject`
  - Rejects a pending approval.
- `POST /api/approvals/[id]/request-revision`
  - Requests revision on an approval.

## Admin and operational endpoints
- `GET /api/dashboard`
  - Returns admin dashboard counts and metrics.
- `GET /api/tenants`
  - Lists tenants.
- `GET /api/customers`
  - Lists customers.
- `GET /api/conversations`
  - Lists conversations.
- `GET /api/managers`
  - Lists managers for a tenant.
- `GET /api/auth/me`
  - Returns current session user info.
- `POST /api/auth/login`
  - Authenticates a user and sets a session cookie.
- `POST /api/auth/logout`
  - Clears the session cookie.
- `POST /api/auth/signup`
  - Creates a user account.
- `POST /api/auth/verify-email`
  - Verifies the user's email.
- `POST /api/auth/resend-verification`
  - Resends verification email.

## Publishing and external integration endpoints
- `GET /api/app/publishing/facebook/connect`
  - Starts Facebook OAuth flow.
- `GET /api/app/publishing/facebook/callback`
  - Handles Facebook OAuth callback.
- `POST /api/app/publishing/facebook/select`
  - Selects a connected Facebook Page.
- `POST /api/app/publishing/post`
  - Publishes content to Facebook.
- `POST /api/app/studio/upload`
  - Uploads studio assets.
- `POST /api/app/studio/caption`
  - Generates captions for studio assets.

## Integration notes
- API routes use `NextResponse.json()` and explicit error handling.
- Most routes are `runtime = "nodejs"` and `dynamic = "force-dynamic"` when they use server-side logic.
- Tenant access is enforced via `resolveAuthorizedTenantId()` and `assertTenantAccessible()` for owner sessions.
- The `provider-router` logs AI request metadata into `ai_request_logs`.

## Known API gaps
- No public versioning; all routes are unversioned.
- The Owner-facing conversational surface is split between two routes in practice.
- Tenant ID is still sometimes accepted from the request body instead of resolved purely from session.
