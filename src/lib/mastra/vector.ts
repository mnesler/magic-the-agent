import { PgVector } from "@mastra/pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is required");
}

export const CARDS_INDEX_NAME = "mtg_cards";
export const CARDS_EMBEDDING_DIMENSION = 1536; // openai/text-embedding-3-small via OpenRouter

export const vectorStore = new PgVector({
  id: "magic-the-agent-vectors",
  connectionString,
  // PgVector opens its own connection pool, separate from src/lib/db/pool.ts.
  // Its default idleTimeoutMillis (30s) is shorter than the gaps between tool
  // calls in normal chat usage, so nearly every semantic search paid a fresh
  // TCP+TLS handshake to Cloud SQL on top of the query itself. Raised to 10
  // minutes so a connection survives normal think/type pauses between turns.
  pgPoolOptions: { idleTimeoutMillis: 10 * 60 * 1000 },
});

// createIndex() is safe to call repeatedly -- @mastra/pg mutex-guards it and
// issues CREATE TABLE IF NOT EXISTS / CREATE EXTENSION IF NOT EXISTS vector
// internally (verified against the compiled source, not just its types).
export async function ensureCardsIndex(): Promise<void> {
  await vectorStore.createIndex({
    indexName: CARDS_INDEX_NAME,
    dimension: CARDS_EMBEDDING_DIMENSION,
    metric: "cosine",
    indexConfig: { type: "hnsw" },
  });
}
