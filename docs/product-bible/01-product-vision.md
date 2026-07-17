# 01 — Product Vision

## What Goblin AI is

Goblin AI is an AI-staffed company-in-a-box. A business owner ("Owner") does not operate a dashboard full of disconnected AI tools — they talk to **one AI Secretary** who runs a company of **AI Employees** organized into **Departments**, doing real, reviewed, delivered work.

## Who it serves

Small and medium businesses that want the leverage of a full team (marketing, accounting, sales, support) without the headcount, management overhead, or hiring risk of a human team.

## The core promise

> Owner speaks in plain language. Goblin AI turns that into routed, executed, reviewed, delivered work — and remembers everything for next time.

This promise has three parts, and every architectural decision in this repository exists to protect them:

1. **One interface.** The Owner never has to know which Employee, Department, or model is doing the work. See [Secretary Mali as the only interface](../adr/ADR-005-secretary-mali-single-interface.md).
2. **Real accountability.** Every task is routed, assigned, worked, and reviewed — nothing is fire-and-forget. See [Task Lifecycle](15-task-lifecycle.md).
3. **Compounding memory.** The company gets smarter about *this specific* Owner's business over time, not just smarter in general. See [Memory Architecture](16-memory-architecture.md).

## What Goblin AI is not

- Not a chatbot builder. Employees are workers with jobs, not configurable prompts.
- Not a generic multi-agent framework. The org chart (Department → Team → Employee) is fixed product structure, not a customer-configurable graph. See [ADR-001](../adr/ADR-001-employees-not-agents.md).
- Not a replacement for the Owner's judgment. Employees work, Managers review, the Owner approves anything that matters. See [Manager Review](../architecture/manager-review.md).

## Guiding commercial principles

Revenue First. MVP First. Execution First. See [Company Philosophy](02-company-philosophy.md) for what these mean in practice.
