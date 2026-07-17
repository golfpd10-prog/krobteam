# API Design — Overview

Design document, not implementation. Business rules: [product-bible/11-api-principles.md](../product-bible/11-api-principles.md).

## Current implemented surface

| Endpoint | Kind | Tables touched |
|---|---|---|
| `POST /api/company-brain/chat` | Conversational (Secretary Mali) | `message_logs`, `sessions`, `tenants` |
| `POST /api/knowledge-assistant` | Conversational (diagnostic/admin RAG tool) | none detected directly |
| `GET /api/conversations` | Admin read | `message_logs` |
| `GET /api/customers` | Admin read | `message_logs`, `message_summary`, `session_summary`, `sessions` |
| `GET /api/dashboard` | Admin read | `knowledge_bases`, `message_logs`, `sessions`, `tenants` |
| `GET /api/knowledge-bases` | Admin read | `knowledge_bases`, `knowledge_chunks`, `knowledge_documents` |
| `POST /api/knowledge-bases/[id]/documents/upload` | Admin write | `knowledge_bases`, `knowledge_chunks`, `knowledge_documents` |
| `POST /api/knowledge-bases/search` | Admin/diagnostic | none detected directly |
| `GET /api/tenants` | Admin read | `tenants` |

## Two kinds of endpoint, permanently

1. **Conversational** — Secretary Mali's surface. Exactly one growing endpoint family (`/api/company-brain/*`), per [ADR-005](../adr/ADR-005-secretary-mali-single-interface.md). The Owner talks here.
2. **Admin** — the dashboard's CRUD/read surface (Knowledge Bases, Tenants, Conversations, Customers, and future Departments/Employees/Tasks screens). The Owner *configures and inspects* here, never converses.

A new feature is either a new Conversational capability reachable through Secretary Mali, or a new Admin screen backing it with inspection/configuration — never a new standalone conversational endpoint (see [product-bible/11-api-principles.md](../product-bible/11-api-principles.md) rule 2).

## Chapter index

- [01-authentication-and-tenant-boundaries.md](01-authentication-and-tenant-boundaries.md)
- [02-resource-endpoints.md](02-resource-endpoints.md)
- [03-request-response-conventions.md](03-request-response-conventions.md)
- [04-versioning-strategy.md](04-versioning-strategy.md)
