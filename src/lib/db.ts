import { Pool } from "pg";

const globalForPg = global as typeof global & {
  pgPool?: Pool;
};

function createPool(): Pool {
  const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    // pg's default connectionTimeoutMillis is 0 (wait forever) -- under
    // real concurrent load (chat polling + a long-running Approve-triggered
    // Marketing Workflow) that turns pool exhaustion into a silent hang
    // instead of a clear, fast error. Bounding it here trades an
    // indefinite stall for a diagnosable failure.
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });

  // An idle client can be dropped by the server, for example when postgres
  // restarts (error 57P01). pg emits that on the pool, and with no listener
  // Node treats it as an uncaught exception. The pool already discards the
  // dead client and opens a new one on the next query, so we only log it,
  // with name and code only and never the query or any values.
  pool.on("error", (error: Error & { code?: string }) => {
    console.error(
      `[db] idle client error: ${error.name}${error.code ? ` (${error.code})` : ""}`,
    );
  });

  return pool;
}

export const db = globalForPg.pgPool ?? createPool();

if (process.env.NODE_ENV !== "production") {
  globalForPg.pgPool = db;
}
