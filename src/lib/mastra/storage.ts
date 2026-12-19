import { PostgresStore } from "@mastra/pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is required");
}

const storagePoolMax = Number(process.env.PG_STORAGE_POOL_MAX ?? 4);

export const storage = new PostgresStore({
  id: "magic-the-agent-storage",
  connectionString,
  max: Number.isFinite(storagePoolMax) && storagePoolMax > 0 ? storagePoolMax : 4,
  idleTimeoutMillis: 10 * 60 * 1000,
});

// @mastra/pg's PostgresStore.init() guards against re-init with a plain
// boolean flag, not a memoized promise -- two calls that both start before
// either finishes both proceed to pin a client, and the second throws
// ("RoutingDbClient already has a pinned client"). This isn't just our own
// route calling init() twice -- @mastra/memory's Memory class holds this
// same `storage` instance and calls its public init() directly as part of
// its own lazy setup (e.g. inside getThreadById), completely bypassing any
// gate we add around our *own* call sites. There is exactly one pin() call
// site in the whole @mastra/pg package (inside this init()), so the only
// way to guarantee it never runs twice concurrently -- regardless of which
// caller (ours or Mastra's internals) triggers it first -- is to memoize
// the method itself on the instance, so every caller shares one promise.
const originalInit = storage.init.bind(storage);
let initPromise: Promise<void> | null = null;
storage.init = () => {
  if (!initPromise) {
    initPromise = originalInit().catch((err) => {
      initPromise = null; // allow a fresh attempt on the next call
      throw err;
    });
  }
  return initPromise;
};

export function ensureStorageReady(): Promise<void> {
  return storage.init();
}
