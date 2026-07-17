# Workflow: Memory Update

Status: **Designed, not implemented**. Mechanics: [architecture/employee-memory.md](../architecture/employee-memory.md), [architecture/company-memory.md](../architecture/company-memory.md).

## Participants

Employee → Employee Memory (always) / Company Memory (only via explicit Owner instruction)

## Steps

1. Task reaches Delivered/Archived (end of [Task Lifecycle](../product-bible/15-task-lifecycle.md)) — the "Learns" stage of the [AI Employee Lifecycle](../product-bible/14-ai-employee-lifecycle.md).
2. The assigned Employee writes a short outcome summary to its `employee_memory` (append-only, no compression in MVP).
3. Separately: if the Owner gives a standing instruction ("never quote a price in chat") rather than feedback on one Task, it is written to `company_memory` instead — never inferred automatically from a single Task's outcome.

## Why these two writes are never the same code path

Employee Memory is per-Employee, high-frequency, low-stakes-per-entry. Company Memory is Organization-wide, low-frequency, high-stakes-per-entry (a wrong standing instruction affects every future Employee interaction). Conflating them risks a single bad Task outcome silently becoming a company-wide rule — see [product-bible/16-memory-architecture.md](../product-bible/16-memory-architecture.md).
