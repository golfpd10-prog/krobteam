# ADR-008: Core Team vs. Specialist Team

## Status

Accepted

## Context

As Departments grow beyond one Manager, new Employees will be added for narrow needs (e.g. a paid-ads specialist inside Marketing). Without a structural distinction, every addition either overloads an existing Employee with unrelated Capabilities, or forces a Department restructure.

## Decision

Every Department has exactly one **Core Team** (the always-on Employees needed for the Department to function — one Manager, one general Worker) and zero-or-many **Specialist Teams** (added for a narrow Capability, additively). See [product-bible/05-team-structure.md](../product-bible/05-team-structure.md).

## Consequences

- Adding a specialist is a new Team + new Employee row, never a redesign of the Department.
- Team is an organizational/routing-hint layer only — not a permissions boundary (that remains at Employee/Capability level) and not a tenant boundary (that remains at Organization level).
- The database anticipates this layer (see [database/02-departments-and-teams.md](../database/02-departments-and-teams.md)) so it does not require a schema change when the first Specialist Team is actually created.
