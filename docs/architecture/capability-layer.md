# Architecture: Capability Layer

Business definition: [product-bible/07-capability-definitions.md](../product-bible/07-capability-definitions.md), [ADR-003](../adr/ADR-003-capability-layer.md).

## Current implementation reality

There is no `capabilities` table or grant-check code today. Every existing "capability" is implicit in which route handler is called: calling `company-brain/chat` *is* exercising the `generate_grounded_answer` capability; calling `knowledge-bases/search` *is* exercising `semantic_search`. Nothing currently checks "is this Employee allowed to do this" because there is only one Employee role (Manager) and no per-Employee capability differentiation yet.

## Target design

```
employee_capabilities (employee_id, capability_key, granted_at)
```

A capability check is: "does a row exist linking this Employee to this `capability_key`?" — a single indexed lookup, not a policy engine. See [Database Design — Employees & Capabilities](../database/03-employees-and-capabilities.md).

## Capability catalog (initial, matching what already exists as code)

| `capability_key` | Backed by |
|---|---|
| `semantic_search` | `src/lib/semantic-search.ts` |
| `generate_grounded_answer` | Company Brain generation step |
| `read_conversation_history` | `message_logs` read |
| `create_task` | Task Engine |

New capabilities are added to this catalog as new Worker behaviors are built — the catalog is a living list, not a fixed enum baked into the database (use a `TEXT` key, not a `CHECK` constraint enum, so adding one is a data change, not schema change — consistent with [Database Principles](../product-bible/10-database-principles.md)).

## Why check at the data layer, not just "trust the prompt"

A prompt-only restriction ("don't do X") is unenforceable and unauditable — it degrades silently as prompts are edited. A data-level grant is checkable, listable, and revocable independent of any specific Employee's prompt.
