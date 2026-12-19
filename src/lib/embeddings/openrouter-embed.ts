import { withRetry } from "@/lib/http/with-retry";

// Hardcoded, not env-configurable: changing the model would silently break
// the fixed 1536-dim pgvector index in src/lib/mastra/vector.ts. Calls
// OpenRouter's REST embeddings endpoint directly (not the
// @openrouter/ai-sdk-provider npm package, whose textEmbeddingModel()
// support requires an `ai` peer dep major version this app isn't on) --
// reuses the existing OPENROUTER_API_KEY, no new secret or dependency.
const EMBEDDING_MODEL = "openai/text-embedding-3-small";
const BATCH_SIZE = 100;
const EMBEDDINGS_URL = "https://openrouter.ai/api/v1/embeddings";

export async function embedTexts(texts: string[]): Promise<number[][]> {
  const results: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    results.push(...(await embedBatch(batch)));
  }
  return results;
}

async function embedBatch(input: string[]): Promise<number[][]> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY is required");
  }

  return withRetry(
    async () => {
      const res = await fetch(EMBEDDINGS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: EMBEDDING_MODEL,
          input,
          encoding_format: "float",
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const err = new Error(
          `OpenRouter embeddings request failed: ${res.status} ${text}`,
        ) as Error & { statusCode?: number };
        err.statusCode = res.status;
        throw err;
      }

      const json = (await res.json()) as {
        data?: { embedding: number[]; index: number }[];
      };
      if (!Array.isArray(json?.data) || json.data.length !== input.length) {
        throw new Error(
          `OpenRouter embeddings returned ${Array.isArray(json?.data) ? json.data.length : "invalid"} item(s) for ${input.length} input(s)`,
        );
      }
      return json.data
        .slice()
        .sort((a, b) => a.index - b.index)
        .map((d) => d.embedding);
    },
    { attempts: 5 },
  );
}
