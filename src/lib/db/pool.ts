import { Pool } from "pg";

declare global {
  var __mtaPgPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required");
  }
  const max = Number(process.env.PG_POOL_MAX ?? 6);
  const statementTimeout = Number(process.env.PG_STATEMENT_TIMEOUT_MS ?? 15_000);
  const p = new Pool({
    connectionString,
    max: Number.isFinite(max) && max > 0 ? max : 6,
    idleTimeoutMillis: 10 * 60 * 1000,
    connectionTimeoutMillis: 5_000,
    statement_timeout:
      Number.isFinite(statementTimeout) && statementTimeout > 0
        ? statementTimeout
        : 15_000,
  });
  p.on("error", (err) => {
    console.error("[pg pool error]", err);
  });
  return p;
}

function getPool(): Pool {
  if (!globalThis.__mtaPgPool) {
    globalThis.__mtaPgPool = createPool();
  }
  return globalThis.__mtaPgPool;
}

const SLOW_QUERY_MS = Number(process.env.PG_SLOW_QUERY_MS ?? 1_500);

function sqlSnippet(text: unknown): string {
  const raw = typeof text === "string" ? text : (text as { text?: string })?.text ?? "";
  return raw.replace(/\s+/g, " ").trim().slice(0, 160);
}

// Promise-style pool.query with timing: slow or failing statements (e.g.
// "canceling statement due to statement timeout") are logged here, since a
// tool that throws only surfaces the error to the model, never to Cloud Run.
async function timedQuery(instance: Pool, ...args: unknown[]) {
  const start = Date.now();
  try {
    const res = await (instance.query as (...a: unknown[]) => Promise<unknown>)(...args);
    const ms = Date.now() - start;
    if (ms >= SLOW_QUERY_MS) console.warn(`[pg slow] ${ms}ms ${sqlSnippet(args[0])}`);
    return res;
  } catch (err) {
    const ms = Date.now() - start;
    const e = err as { code?: string; message?: string };
    console.error(`[pg error] ${ms}ms code=${e.code ?? "?"} ${e.message ?? err} :: ${sqlSnippet(args[0])}`);
    throw err;
  }
}

// Reuse the pool across hot reloads / module re-evaluations, initialized lazily
// so Next.js build-time route collection does not fail before Cloud Run injects
// runtime secrets.
export const pool: Pool = new Proxy({} as Pool, {
  get(_target, prop) {
    const instance = getPool();
    if (prop === "query") {
      return (...args: unknown[]) =>
        typeof args[args.length - 1] === "function"
          ? (instance.query as (...a: unknown[]) => unknown)(...args) // callback style: untouched
          : timedQuery(instance, ...args);
    }
    const value = Reflect.get(instance, prop, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});
