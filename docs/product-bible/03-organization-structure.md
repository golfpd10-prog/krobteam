# 03 — Organization Structure

Goblin AI models every customer as an **Organization** — one Owner's company, running its own set of Departments, Employees, Knowledge, and Memory, fully isolated from every other Organization.

## The hierarchy

```
Organization              (today: tenants)
  └── Department          (e.g. Development, Revenue, Growth, Accounting, Marketing)
        └── Team          (Core Team vs Specialist Team, see 05-team-structure.md)
              └── Employee   (Manager or Worker, see 06-employee-definitions.md)
```

## Organization = Tenant

Today's `tenants` table (see [Database Design — Organization & Tenancy](../database/01-organization-and-tenancy.md)) already implements Organization. Foundation v1 does not rename this table or introduce a parallel concept — "Organization" is the product-bible name for what the database calls a tenant. Every table below Organization carries a `tenant_id` boundary; this is non-negotiable (see [Database Principles](10-database-principles.md)).

## The Owner

The Owner is the human who owns the Organization. The Owner does not manage Departments or Employees directly — the Owner talks to **Secretary Mali**, who is the only interface into the Organization's Departments. See [ADR-005](../adr/ADR-005-secretary-mali-single-interface.md).

## Why this hierarchy, and not a flat list of agents

A flat list of agents forces the Owner to know which agent to ask. A fixed org chart lets the Owner speak the way they'd speak to a real company ("ask marketing to draft a post") and lets Secretary Mali resolve *who* handles it. See [ADR-001](../adr/ADR-001-employees-not-agents.md) and [ADR-002](../adr/ADR-002-department-router.md).
