# 05 — Team Structure

A **Team** is the optional layer between Department and Employee. Not every Department needs multiple Teams on day one — the layer exists so growth doesn't force a schema change later (see [Database Principles](10-database-principles.md)).

## Core Team vs Specialist Team

- **Core Team** — the always-on Employees a Department needs to function at all (e.g. one Manager, one general-purpose Worker). Every Department has exactly one Core Team.
- **Specialist Team** — additional Employees added for a narrow Capability (e.g. a "Paid Ads Specialist" inside Marketing, an "Invoice Reconciliation Specialist" inside Accounting). A Department may have zero or many Specialist Teams.

See [ADR-008](../adr/ADR-008-core-team-vs-specialist-team.md) for why this split exists rather than a single flat Employee list per Department.

## Why Team exists as its own concept

Without it, "add a specialist" would mean either overloading an existing Employee with unrelated Capabilities, or restructuring the Department. With it, growth is additive: a new Specialist Team is a new row, not a redesign. This directly serves the "stable enough that future implementation is execution, not architecture discussion" goal of Foundation v1.

## What Team does not do

A Team is not a permissions boundary and not a separate tenant boundary — both of those live at Organization and Department level. Team is purely an organizational grouping for readability and routing hints (see [Department Router](../architecture/department-router.md)).
