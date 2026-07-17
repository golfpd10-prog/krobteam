# 07 — Capability Definitions

A **Capability** is a single, named thing an Employee is allowed to do — e.g. `semantic_search`, `draft_blog_post`, `send_email`, `read_conversation_history`. Capabilities are the unit of permission and the unit of composition for Employees.

## Why a Capability Layer exists

Without it, "what can this Employee do" is answered by reading its prompt — unenforceable and unauditable. With it, capability is a data-level fact: granted, revoked, and checked before an Employee acts. See [ADR-003](../adr/ADR-003-capability-layer.md) and [architecture/capability-layer.md](../architecture/capability-layer.md).

## Capability vs Provider

A Capability is *what* an Employee can do (e.g. "search company knowledge"). A Provider binding is *which underlying service* fulfills it (e.g. OpenAI `text-embedding-3-small` + Postgres hybrid search). Capabilities are stable product concepts; Provider bindings can change without changing an Employee's Capabilities. See [08-provider-layer.md](08-provider-layer.md).

## Examples that exist today (informally)

The current `knowledge-assistant` and `company-brain/chat` routes already exercise what will become the `semantic_search` and `generate_grounded_answer` Capabilities — today hardcoded into route handlers rather than modeled as data. Foundation v1 does not require migrating these immediately; it requires that the *next* Capability be modeled correctly rather than hardcoded again. See [Database Design — Employees & Capabilities](../database/03-employees-and-capabilities.md).

## Granting rule

A Capability is granted to an Employee, never to a Department or Team directly. Department/Team-level "defaults" are a future convenience, not a Foundation v1 requirement — avoid building it until a second Department needs it (Revenue First, MVP First).
