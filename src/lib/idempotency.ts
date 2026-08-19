import { createHash } from "crypto";

// Shared by publishing/post, studio/scheduled-posts, and any future route
// that needs "same idempotency_key, same content -> replay; same key,
// different content -> 409" semantics (post_groups.payload_hash /
// studio_scheduled_posts.payload_hash, see their own migrations' comments).
// Deliberately takes an already-built plain object with a fixed, explicit
// key order chosen by the caller -- never raw file bytes (too expensive to
// hash for a video upload, and unnecessary: file name + size is enough to
// detect "this is a different attachment") and never a token/secret.
export function hashIdempotencyPayload(payload: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function isUniqueViolationOn(
  error: unknown,
  constraintName: string,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === "23505" &&
    "constraint" in error &&
    (error as { constraint: unknown }).constraint === constraintName
  );
}

// Thrown when a caller-supplied idempotencyKey matches a prior request
// whose payload_hash is DIFFERENT -- callers turn this into an HTTP 409,
// never a silent reuse of the stale prior result.
export class IdempotencyConflictError extends Error {
  constructor(idempotencyKey: string) {
    super(
      `idempotencyKey "${idempotencyKey}" was already used with a different request`,
    );
    this.name = "IdempotencyConflictError";
  }
}
