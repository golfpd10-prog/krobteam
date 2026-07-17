# API: Request/Response Conventions

## Success responses

JSON body, camelCase keys (matching existing `CompanyBrainResponse` shape: `sessionId`, `knowledgeBaseId`, `resultCount`, etc.) even though the database uses `snake_case` — the route handler is the translation boundary. Do not leak `snake_case` database column names into API responses.

## Error responses

Matches existing convention (`company-brain/chat`):

```json
{ "error": "short machine-oriented code", "message": "human-readable explanation" }
```

`message` is what's shown to the Owner (via Secretary Mali or the admin UI); `error` is for logs/programmatic handling. Both new and existing endpoints follow this shape — do not introduce a second error envelope format.

## Pagination

Not yet standardized (no paginated list endpoint currently inspected beyond simple `GET` lists). When a list endpoint needs pagination (e.g. `GET /api/tasks` at scale), use cursor-based pagination (`?after=<id>&limit=<n>`) rather than offset-based, since Task/Employee lists are expected to grow append-mostly. Do not build pagination into an endpoint before it has enough rows to need it (MVP First).

## Request validation

Match the existing pattern in `company-brain/chat/route.ts`: parse into an explicit `unknown`-typed request-body type, validate each field with a small parser function (e.g. `parsePositiveInteger`), reject with a 400 + `message` on first failure. No schema-validation library (e.g. zod) is introduced by this Foundation freeze — the existing hand-written validation is sufficient at current complexity; revisit only if validation logic becomes duplicated across many endpoints.

## Timestamps

ISO 8601 strings in responses (Postgres `TIMESTAMPTZ` serializes this way by default via `pg`) — no custom timestamp formatting.
