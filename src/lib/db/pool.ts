import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is required");
}

declare global {
  var __mtaPgPool: Pool | undefined;
}

function createPool(): Pool {
  const max = Number(process.env.PG_POOL_MAX ?? 6);
  const p = new Pool({
    connectionString,
    max: Number.isFinite(max) && max > 0 ? max : 6,
    idleTimeoutMillis: 10 * 60 * 1000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
  });
  p.on("error", (err) => {
    console.error("[pg pool error]", err);
  });
  return p;
}

// Reuse the pool across hot reloads / module re-evaluations.
// pg's default idleTimeoutMillis (10s) is shorter than normal gaps between
// requests, so connections were closed and re-established (fresh TCP+TLS
// handshake to Cloud SQL) far more often than necessary. Raised to match
// src/lib/mastra/vector.ts's pool.
export const pool: Pool = globalThis.__mtaPgPool ?? createPool();
globalThis.__mtaPgPool = pool;
