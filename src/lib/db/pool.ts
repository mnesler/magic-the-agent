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
// pg's default idleTimeoutMillis (10s) is shorter than normal gaps between
// requests, so connections were closed and re-established (fresh TCP+TLS
// handshake to Cloud SQL) far more often than necessary. Raised to match
// src/lib/mastra/vector.ts's pool.
export const pool: Pool =
  globalThis.__mtaPgPool ?? new Pool({ connectionString, idleTimeoutMillis: 10 * 60 * 1000 });

if (process.env.NODE_ENV !== "production") {
  globalThis.__mtaPgPool = pool;
}
