import { db } from "@/lib/db";

/**
 * Atomically deducts credits from a tenant's balance and writes the
 * matching credit_transactions ledger row in the same transaction. Returns
 * false (never throws) when the balance is insufficient -- callers treat
 * "not enough credits" as an expected outcome, not an error path. The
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
          tenant_id, amount, type, reference_id, balance_after
        )
        VALUES ($1, $2, $3, $4, $5);
      `,
      [tenantId, -amount, type, referenceId, newBalance],
    );

    await client.query("COMMIT");

    return true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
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
 * only the ledger-side half of a future top-up flow.
 */
export async function addCredits(
  tenantId: number,
  amount: number,
  type: string,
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
          tenant_id, amount, type, reference_id, balance_after
        )
        VALUES ($1, $2, $3, NULL, $4);
      `,
      [tenantId, amount, type, newBalance],
    );

    await client.query("COMMIT");

    return newBalance;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
