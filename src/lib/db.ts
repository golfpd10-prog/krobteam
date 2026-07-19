import { Pool } from "pg";

const globalForPg = global as typeof global & {
  pgPool?: Pool;
};

export const db =
  globalForPg.pgPool ??
  new Pool({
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

if (process.env.NODE_ENV !== "production") {
  globalForPg.pgPool = db;
}
