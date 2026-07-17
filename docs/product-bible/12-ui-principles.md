# 12 — UI Principles

## Non-negotiable rules

1. **UI is a representation of a workflow that already exists on paper.** No screen ships before the workflow it renders is documented under [`docs/workflows/`](../workflows/). See [Workflow Rules](09-workflow-rules.md).
2. **`MainLayout` + `Sidebar` + `Topbar` is the one admin shell.** New pages compose into it; they do not introduce a second layout system.
3. **`PageHeader`, `StatCard`, `StatusBadge`, `ChannelAvatar` are the shared vocabulary for admin screens.** Reuse before creating a new primitive (see [Company Philosophy](02-company-philosophy.md)).
4. **TailwindCSS utility classes, no separate CSS/component library.** Consistent with the current `src/components/` structure.
5. **The Owner-facing UI shows Organization → Department → Employee → Task state, never raw engine internals.** Provider names, model IDs, and routing scores (as currently surfaced in Knowledge Assistant's debug view) are diagnostic, not primary UI — keep them secondary/collapsible.

## Why UI comes after Workflow Design in the implementation sequence

Building a screen before the underlying workflow is fixed means the screen gets rebuilt the moment the workflow is corrected. Workflow-first avoids throwaway UI work — directly serves Execution First (see [Company Philosophy](02-company-philosophy.md)).
