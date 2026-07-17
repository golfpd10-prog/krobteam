# API: Resource Endpoints

Target REST surface as Foundation concepts get implementations. Existing endpoints (see [00-overview.md](00-overview.md)) are not renamed.

## Conversational (Secretary Mali)

| Endpoint | Purpose |
|---|---|
| `POST /api/company-brain/chat` | Existing. Owner ↔ Secretary Mali turn. Target: branches internally into knowledge-question vs. work-request handling (see [architecture/secretary-mali.md](../architecture/secretary-mali.md)) without changing this endpoint's contract. |

## Admin — Organization structure (new, once tables exist)

| Endpoint | Purpose |
|---|---|
| `GET /api/departments` | List Departments for the authenticated Organization |
| `GET /api/departments/[id]/employees` | List Employees in a Department |
| `GET /api/employees/[id]` | Employee detail incl. Capabilities |
| `GET /api/tasks` | List Tasks, filterable by status/department |
| `GET /api/tasks/[id]` | Task detail incl. lifecycle history |

## Admin — existing, unchanged

`knowledge-bases`, `knowledge-assistant`, `tenants`, `conversations`, `customers`, `dashboard` — see [00-overview.md](00-overview.md) for current shape. No redesign proposed; Foundation v1 does not touch what already works.

## Endpoint design rules

1. **One resource per route file**, matching the existing `src/app/api/<resource>/route.ts` convention.
2. **Nested resources use nested paths** (`/departments/[id]/employees`), matching the existing `/knowledge-bases/[id]/documents/upload` precedent — not query-string filtering for hierarchy.
3. **List endpoints return arrays scoped to the caller's Organization only** — never accept a `tenantId` query param that widens scope (see [01-authentication-and-tenant-boundaries.md](01-authentication-and-tenant-boundaries.md)).
4. **Write endpoints that create a Task go through the Department Router / Task Engine**, never insert directly into `tasks` from a route handler bypassing routing logic (see [architecture/task-engine.md](../architecture/task-engine.md)).
