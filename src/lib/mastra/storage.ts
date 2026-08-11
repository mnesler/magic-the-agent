import { PostgresStore } from "@mastra/pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is required");
}

export const storage = new PostgresStore({
  id: "magic-the-agent-storage",
  connectionString,
});

// @mastra/pg's PostgresStore.init() guards against re-init with a plain
// boolean flag, not a memoized promise -- two calls that both start before
// either finishes both proceed to pin a client, and the second throws
// ("RoutingDbClient already has a pinned client"). Memory.getThreadById()
// touches multiple domain stores that each guard-and-init independently, so
// this reliably fires on the very first storage call of the process.
// Fixing it requires making sure init() has *fully resolved* before that
// first call happens, so every internal guard check already sees
// isInitialized === true and short-circuits.
let readyPromise: Promise<void> | null = null;

export function ensureStorageReady(): Promise<void> {
  if (!readyPromise) {
    readyPromise = storage.init().catch((err) => {
      readyPromise = null; // allow the next caller to retry from scratch
      throw err;
    });
  }
  return readyPromise;
}
