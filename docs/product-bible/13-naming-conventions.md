# 13 — Naming Conventions

One vocabulary, used identically in product docs, code, and conversation. When a new concept is introduced, it is added to this table before it is used anywhere else.

## Canonical terms

| Term | Meaning | Do not use instead |
|---|---|---|
| Organization | One customer/tenant | "Account", "Company" (ambiguous with "Company Brain" / "Company Memory") |
| Department | Fixed functional area | "Team" (Team is a sub-unit, see [05](05-team-structure.md)) |
| Team | Core Team or Specialist Team within a Department | "Squad", "Group" |
| Employee | An AI worker (Manager, Worker, or Secretary role) | "Agent", "Bot" |
| Manager | Employee role supervising a Department | "Lead" |
| Worker | Employee role executing Tasks | "Assistant" (reserved for Owner-facing UI copy only) |
| Secretary Mali | The one Owner-facing conversational Employee | "Chatbot", "Assistant" |
| Capability | A single permitted action an Employee can take | "Skill", "Tool" (reserved for provider-level function calling) |
| Provider | An external AI/service vendor + model | "Model" (Model is one attribute of a Provider binding) |
| Task | A unit of routed, assigned, reviewable work | "Job", "Ticket" |
| Workflow | A named, fixed sequence of steps across Employees | "Pipeline", "Flow" |
| Knowledge Base | A named collection of Documents for one Organization | "Corpus" |
| Owner | The human customer operating the Organization | "User", "Admin" (reserved for internal Goblin staff, if ever introduced) |

## Code-level conventions

- Database: `snake_case` tables/columns, singular concept / plural table name (`tasks`, `managers`, `tenants`).
- TypeScript: `camelCase` variables/functions, `PascalCase` types/components, matching the existing `src/` codebase.
- Files: numbered chapters (`NN-kebab-case.md`) inside `product-bible/`; unnumbered `kebab-case.md` everywhere else in `docs/`.

## Enforcement

Naming drift is a documentation bug. If code and docs disagree on a term, the docs are updated to match reality only after confirming which one is actually correct — never silently.
