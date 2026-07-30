// In-memory rate limiter, reused across auth endpoints (login, signup).
// Single container, no cross-instance store (e.g. Redis) yet -- counts
// reset on deploy/restart and won't be shared if this ever runs as more
// than one replica. Revisit with a shared store if/when the app scales
// beyond one instance.

type Bucket = { count: number; resetAt: number };

export type RateLimiter = {
  check(key: string): { allowed: boolean; retryAfterSeconds?: number };
  record(key: string): void;
  clear(key: string): void;
};

export function createRateLimiter(
  windowMs: number,
  maxAttempts: number,
): RateLimiter {
  const attemptsByKey = new Map<string, Bucket>();

  function sweepExpired(now: number): void {
    for (const [key, entry] of attemptsByKey) {
      if (entry.resetAt <= now) {
        attemptsByKey.delete(key);
      }
    }
  }

  return {
    check(key: string) {
      const now = Date.now();
      const entry = attemptsByKey.get(key);

      if (!entry || entry.resetAt <= now) {
        return { allowed: true };
      }

      if (entry.count >= maxAttempts) {
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000),
        };
      }

      return { allowed: true };
    },

    record(key: string) {
      const now = Date.now();

      if (attemptsByKey.size > 10_000) {
        sweepExpired(now);
      }

      const entry = attemptsByKey.get(key);

      if (!entry || entry.resetAt <= now) {
        attemptsByKey.set(key, { count: 1, resetAt: now + windowMs });
        return;
      }

      entry.count += 1;
    },

    clear(key: string) {
      attemptsByKey.delete(key);
    },
  };
}

export function getClientKey(request: {
  headers: { get(name: string): string | null };
}): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const ip = forwardedFor?.split(",")[0]?.trim();
  return ip || "unknown";
}
