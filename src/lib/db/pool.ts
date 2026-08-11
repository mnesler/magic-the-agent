import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is required");
}

declare global {
  // eslint-disable-next-line no-var
  var __mtaPgPool: Pool | undefined;
}

// Reuse the pool across hot reloads / module re-evaluations in dev.
export const pool: Pool =
  globalThis.__mtaPgPool ?? new Pool({ connectionString });

if (process.env.NODE_ENV !== "production") {
  globalThis.__mtaPgPool = pool;
}
