# 16 — Memory Architecture

Memory is what lets Goblin AI get better about *this specific* Owner's business over time (see [Product Vision](01-product-vision.md)). Full system design is in [architecture/company-memory.md](../architecture/company-memory.md) and [architecture/employee-memory.md](../architecture/employee-memory.md); this chapter defines ownership and scope.

## The six memory systems

| Memory | Owned by | Scope | Storage today | Retrieval |
|---|---|---|---|---|
| Company Memory | Organization | Facts true about the whole Organization (brand voice, policies, standing instructions) | Not yet implemented — closest today: Knowledge Base documents | Loaded into every Employee's context when relevant |
| Employee Memory | One Employee | What that Employee has learned doing its job (past tasks, outcomes, corrections) | Not yet implemented | Loaded when the Employee receives a new Task |
| Customer Memory | One end-customer of the Organization | Facts about a specific customer of the Owner's business | Partially implemented via `message_summary` / `session_summary` | Loaded when handling that customer's conversation |
| Conversation Memory | One conversation/session | Turn-by-turn history for continuity within a session | Implemented: `sessions`, `message_logs` | Loaded as `conversationHistory` (see `company-brain/chat` route) |
| Temporary Memory | One Task or one request | Scratch state that does not need to outlive the Task | In-process only (request lifetime) | Never persisted |
| Long-term Memory | Organization or Employee | Distilled, durable knowledge promoted from Conversation/Customer/Employee memory | Not yet implemented | Retrieved via [RAG](17-rag-knowledge-architecture.md)-style search once it exists |

## Ownership rule

Every memory record belongs to exactly one owner (an Organization, an Employee, or a customer) and never leaks across Organizations — same tenant boundary rule as [Database Principles](10-database-principles.md).

## Scope rule

A memory system's scope determines its lifetime: Temporary Memory dies with the request; Conversation Memory dies (or archives) with the session; Employee/Company/Long-term Memory persist indefinitely; Customer Memory persists as long as the customer relationship does.

## What is real today vs. designed-not-built

Conversation Memory and (partially) Customer Memory are the only systems with running code today. Company Memory, Employee Memory, and Long-term Memory are Foundation-defined so that when Worker Employees are built (see [14-ai-employee-lifecycle.md](14-ai-employee-lifecycle.md)), memory has a home to write into on day one instead of being bolted on later.

## Future expansion

Promotion rules (when does Conversation Memory get distilled into Long-term Memory?) and forgetting/expiry policy are explicitly deferred — do not design them until a real Employee needs them (MVP First).
