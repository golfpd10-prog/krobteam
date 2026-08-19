import { db } from "@/lib/db";

// Thrown by deductCredits()/addCredits() when the caller-supplied
// idempotencyKey collides with an existing credit_transactions row (see
// credit_transactions_idempotency_key_unique,
// 20260819_add_idempotency_to_credit_transactions.sql) -- means this exact
// charge/refund was already recorded, so the caller should treat it as
// "already handled" rather than retry the compensating action (which
// would double-charge/double-refund). Distinct from returning false the
// way insufficient-balance does, since "already processed" and "can't
// afford it" need different caller handling.
export class DuplicateCreditTransactionError extends Error {
  constructor(idempotencyKey: string) {
    super(
      `A credit transaction with idempotency key "${idempotencyKey}" already exists`,
    );
    this.name = "DuplicateCreditTransactionError";
  }
}

function isUniqueViolationOn(error: unknown, constraintName: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: unknown }).code === "23505" &&
    "constraint" in error &&
    (error as { constraint: unknown }).constraint === constraintName
  );
}

export type CreditTransactionOptions = {
  // Free-text audit note (e.g. "Veo generation failed: <error message>") --
  // see credit_transactions.reason's own column comment.
  reason?: string;
  // Caller-supplied key that makes this specific charge/refund impossible
  // to record twice -- see DuplicateCreditTransactionError above. Not
  // required (existing call sites that don't pass one behave exactly as
  // before), but every NEW call site added during the 2026-08-19 Studio
  // fix pass does pass one, generated fresh per generation attempt (e.g.
  // `crypto.randomUUID()`), since there is no generation-job table yet to
  // derive a stable id from (that's the deferred Generation Job System
  // work, not this pass).
  idempotencyKey?: string;
};

/**
 * Atomically deducts credits from a tenant's balance and writes the
 * matching credit_transactions ledger row in the same transaction. Returns
 * false (never throws for insufficient balance) when the balance is
 * insufficient -- callers treat "not enough credits" as an expected
 * outcome, not an error path. DOES throw DuplicateCreditTransactionError
 * if options.idempotencyKey collides with an existing row. The
 * WHERE balance >= $amount clause makes the balance check and the
 * decrement a single atomic statement, so concurrent calls for the same
 * tenant can't both read a stale balance and double-spend (Postgres takes
 * the row lock as part of the UPDATE itself -- no separate SELECT ... FOR
 * UPDATE needed, unlike src/lib/approvals.ts's pattern, since there's no
 * decision to make between the read and the write here).
 */
export async function deductCredits(
  tenantId: number,
  amount: number,
  type: string,
  referenceId: number | null,
  options?: CreditTransactionOptions,
): Promise<boolean> {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(
      "deductCredits amount must be a positive integer",
    );
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const updated = await client.query<{
      balance: number;
    }>(
      `
        UPDATE tenant_credits
        SET balance = balance - $2,
            updated_at = NOW()
        WHERE tenant_id = $1
          AND balance >= $2
        RETURNING balance;
      `,
      [tenantId, amount],
    );

    const newBalance = updated.rows[0]?.balance;

    if (newBalance === undefined) {
      await client.query("ROLLBACK");
      return false;
    }

    await client.query(
      `
        INSERT INTO credit_transactions (
          tenant_id, amount, type, reference_id, balance_after, reason, idempotency_key
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7);
      `,
      [
        tenantId,
        -amount,
        type,
        referenceId,
        newBalance,
        options?.reason ?? null,
        options?.idempotencyKey ?? null,
      ],
    );

    await client.query("COMMIT");

    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);

    if (
      options?.idempotencyKey &&
      isUniqueViolationOn(error, "credit_transactions_idempotency_key_unique")
    ) {
      throw new DuplicateCreditTransactionError(options.idempotencyKey);
    }

    throw error;
  } finally {
    client.release();
  }
}

/**
 * Atomically adds credits to a tenant's balance (creating the
 * tenant_credits row on first use -- Owners start at 0, there is no
 * auto-grant) and writes the matching credit_transactions ledger row.
 * Returns the new balance. No payment processing happens here -- this is
 * only the ledger-side half of a future top-up flow. DOES throw
 * DuplicateCreditTransactionError if options.idempotencyKey collides with
 * an existing row -- see deductCredits' own comment.
 */
export async function addCredits(
  tenantId: number,
  amount: number,
  type: string,
  options?: CreditTransactionOptions & { referenceId?: number | null },
): Promise<number> {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(
      "addCredits amount must be a positive integer",
    );
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const upserted = await client.query<{
      balance: number;
    }>(
      `
        INSERT INTO tenant_credits (tenant_id, balance, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (tenant_id) DO UPDATE
          SET balance = tenant_credits.balance + $2,
              updated_at = NOW()
        RETURNING balance;
      `,
      [tenantId, amount],
    );

    const newBalance = upserted.rows[0].balance;

    await client.query(
      `
        INSERT INTO credit_transactions (
          tenant_id, amount, type, reference_id, balance_after, reason, idempotency_key
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7);
      `,
      [
        tenantId,
        amount,
        type,
        options?.referenceId ?? null,
        newBalance,
        options?.reason ?? null,
        options?.idempotencyKey ?? null,
      ],
    );

    await client.query("COMMIT");

    return newBalance;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);

    if (
      options?.idempotencyKey &&
      isUniqueViolationOn(error, "credit_transactions_idempotency_key_unique")
    ) {
      throw new DuplicateCreditTransactionError(options.idempotencyKey);
    }

    throw error;
  } finally {
    client.release();
  }
}
