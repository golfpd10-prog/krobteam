# Goblin Foundation v1 — Documentation Root

This is the permanent Source of Truth for Goblin AI, frozen as a one-time architecture milestone before further production code is written. Nothing here is implementation — see [FOUNDATION-REVIEW.md](FOUNDATION-REVIEW.md) for what's real today vs. designed for later.

## Canonical ownership (read this first)

Every concept has exactly one home. If you're about to write something down, find its home below before duplicating it:

| Category | Answers | Location |
|---|---|---|
| Product Bible | What does this mean for the business, and why | [`product-bible/`](product-bible/00-index.md) |
| Architecture | How does the system actually work internally | [`architecture/`](architecture/) |
| Database | Where is this persisted, and why does the table exist | [`database/`](database/00-overview.md) |
| API | How is this communicated over the wire | [`api/`](api/00-overview.md) |
| Workflow | What is the ordered sequence of steps and participants | [`workflows/`](workflows/) |
| ADR | Why was this decided, once, permanently | [`adr/`](adr/) |
| Runbook | How do we operate this in production | [`runbooks/`](runbooks/) |

If documentation overlaps, link — never repeat.

## Full tree

```
docs/
├── README.md                      (this file)
├── FOUNDATION-REVIEW.md            (risk register + implementation roadmap)
├── product-bible/                  00-index … 18-future-roadmap (19 chapters)
├── architecture/                   14 subsystem docs
├── adr/                            ADR-001 … ADR-008
├── database/                       00-overview … 08-naming-conventions
├── api/                            00-overview … 04-versioning-strategy
├── workflows/                      8 workflow docs
└── runbooks/                       7 operational docs
```

## Start here depending on your role

- **New engineer**: [product-bible/00-index.md](product-bible/00-index.md) → [architecture/](architecture/) for the subsystem you're touching → the relevant [ADR](adr/) for *why* it's shaped that way.
- **Operator**: [runbooks/](runbooks/) directly.
- **Product/Owner decision-maker**: [product-bible/00-index.md](product-bible/00-index.md) and [FOUNDATION-REVIEW.md](FOUNDATION-REVIEW.md) for open decisions.
