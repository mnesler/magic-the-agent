import { pool } from "@/lib/db/pool";
import { vectorStore, CARDS_INDEX_NAME } from "@/lib/mastra/vector";
import { embedTexts } from "@/lib/embeddings/openrouter-embed";
import type { ManaColor, MTGCard } from "./types";

function rowToCard(row: any): MTGCard {
  return {
    id: row.oracle_id,
    name: row.name,
    manaCost: row.mana_cost,
    cmc: Number(row.cmc),
    colors: row.colors as ManaColor[],
    colorIdentity: row.color_identity as ManaColor[],
    type: row.type_line,
    rarity: row.rarity,
    text: row.oracle_text,
    imageUrl: row.image_url ?? "",
    producedMana: (row.produced_mana ?? []) as ManaColor[],
    priceUsd: row.price_usd !== null && row.price_usd !== undefined ? Number(row.price_usd) : null,
  };
}

export async function getCardById(oracleId: string): Promise<MTGCard | null> {
  const { rows } = await pool.query(`SELECT * FROM mta_cards WHERE oracle_id = $1`, [
    oracleId,
  ]);
  return rows.length > 0 ? rowToCard(rows[0]) : null;
}

// Batch lookup -- avoids N+1 queries when hydrating a list of card ids
// (deck cards, proposal adds/removes, vector search results).
export async function getCardsByIds(oracleIds: string[]): Promise<Map<string, MTGCard>> {
  const uniqueIds = Array.from(new Set(oracleIds));
  if (uniqueIds.length === 0) return new Map();
  const { rows } = await pool.query(
    `SELECT * FROM mta_cards WHERE oracle_id = ANY($1::uuid[])`,
    [uniqueIds],
  );
  const map = new Map<string, MTGCard>();
  for (const row of rows) {
    const card = rowToCard(row);
    map.set(card.id, card);
  }
  return map;
}

export async function getCardByName(name: string): Promise<MTGCard | null> {
  const { rows } = await pool.query(`SELECT * FROM mta_cards WHERE lower(name) = lower($1)`, [
    name,
  ]);
  if (rows.length > 0) return rowToCard(rows[0]);

  // Double-faced cards are stored as "Front // Back" but users (and the
  // agent) write just the front face. Accept only an unambiguous match.
  const { rows: dfcRows } = await pool.query(
    `SELECT * FROM mta_cards WHERE lower(name) LIKE lower($1) || ' // %' LIMIT 2`,
    [name],
  );
  return dfcRows.length === 1 ? rowToCard(dfcRows[0]) : null;
}

// ILIKE treats %, _ and \ as metacharacters; user-supplied search text must
// match them literally.
function escapeLike(query: string): string {
  return query.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

// Prefix matches rank first, then alphabetical -- for lookup-card.
export async function searchCardsByName(query: string, limit = 5): Promise<MTGCard[]> {
  const q = escapeLike(query);
  const { rows } = await pool.query(
    `SELECT * FROM mta_cards
     WHERE name ILIKE '%' || $1 || '%' ESCAPE '\\'
     ORDER BY (name ILIKE $1 || '%' ESCAPE '\\') DESC, name
     LIMIT $2`,
    [q, limit],
  );
  return rows.map(rowToCard);
}

// Resolve a card the way the propose/create tools need: exact name first
// (including the DFC front-face fallback), then a single unambiguous
// prefix match. Deliberately conservative -- a wrong silent resolution is
// worse than a rejection the agent can relay and retry via lookup-card.
export async function resolveCardByName(name: string): Promise<MTGCard | null> {
  const exact = await getCardByName(name);
  if (exact) return exact;

  const candidates = await searchCardsByName(name, 2);
  if (
    candidates.length >= 1 &&
    candidates[0].name.toLowerCase().startsWith(name.toLowerCase()) &&
    (candidates.length === 1 ||
      !candidates[1].name.toLowerCase().startsWith(name.toLowerCase()))
  ) {
    return candidates[0];
  }
  return null;
}

// Plain name search, not vector search -- users picking a commander almost
// always know (part of) the name, and this is far cheaper than embedding
// every keystroke. Used by the deck-creation commander picker.
export async function searchCommanderCandidates(
  query: string,
  limit = 20,
): Promise<MTGCard[]> {
  const q = escapeLike(query);
  const { rows } = await pool.query(
    `SELECT * FROM mta_cards
     WHERE is_commander_eligible AND name ILIKE '%' || $1 || '%' ESCAPE '\\'
     ORDER BY (name ILIKE $1 || '%' ESCAPE '\\') DESC, name
     LIMIT $2`,
    [q, limit],
  );
  return rows.map(rowToCard);
}

export interface RagTiming {
  embedMs: number; // OpenRouter embeddings API round trip
  vectorQueryMs: number; // pgvector cosine-similarity query round trip
  hydrateMs: number; // batch Postgres fetch of the matched rows' full data
  totalMs: number;
}

// The real RAG search: embeds the query, vector-searches mtg_cards, hydrates
// full rows from Postgres, then filters by color identity / exclusions in
// JS (the vector filter DSL has no subset/containment operator, so this
// can't be pushed into the vector query itself -- over-fetch instead).
// Each network/DB hop is timed separately -- the embedding call and the
// vector query are two genuinely different round trips (OpenRouter over
// HTTPS vs. Postgres), and callers surface this breakdown to the user.
export async function searchCardsByText(
  query: string,
  opts: {
    colorIdentity?: ManaColor[];
    excludeIds?: string[];
    limit?: number;
    maxPriceUsd?: number;
  } = {},
): Promise<{ results: (MTGCard & { score: number })[]; timing: RagTiming }> {
  const limit = opts.limit ?? 6;
  const start = Date.now();

  const embedStart = Date.now();
  const [queryVector] = await embedTexts([query]);
  const embedMs = Date.now() - embedStart;

  const vectorStart = Date.now();
  const results = await vectorStore.query({
    indexName: CARDS_INDEX_NAME,
    queryVector,
    topK: Math.max(limit * 5, 30),
  });
  const vectorQueryMs = Date.now() - vectorStart;

  if (results.length === 0) {
    return { results: [], timing: { embedMs, vectorQueryMs, hydrateMs: 0, totalMs: Date.now() - start } };
  }

  const excludeSet = new Set(opts.excludeIds ?? []);
  const identitySet = opts.colorIdentity ? new Set(opts.colorIdentity) : null;

  const hydrateStart = Date.now();
  const cardMap = await getCardsByIds(results.map((r) => r.id));
  const hydrateMs = Date.now() - hydrateStart;

  const scored: (MTGCard & { score: number })[] = [];
  for (const result of results) {
    const card = cardMap.get(result.id);
    if (!card) continue;
    if (excludeSet.has(card.id)) continue;
    if (identitySet && !card.colorIdentity.every((c) => identitySet.has(c))) continue;
    // Basic lands have NULL prices (effectively free) -- a budget filter
    // should never exclude them.
    if (
      opts.maxPriceUsd != null &&
      !card.type.includes("Basic Land") &&
      (card.priceUsd == null || card.priceUsd > opts.maxPriceUsd)
    )
      continue;
    scored.push({ ...card, score: result.score });
  }
  scored.sort((a, b) => b.score - a.score);

  return {
    results: scored.slice(0, limit),
    timing: { embedMs, vectorQueryMs, hydrateMs, totalMs: Date.now() - start },
  };
}

// MUST stay semantically identical to db/migrations/0005_commander_
// eligibility_backfill.sql and the ingest-time flag in scripts/
// ingest-cards.ts: legendary creatures of any kind ("Legendary Artifact
// Creature" included), plus anything whose text grants commanderhood
// (planeswalkers like Teferi, Temporal Archmage; vehicles; etc.).
export function isCommanderEligible(card: MTGCard): boolean {
  return (
    (/^Legendary\b/.test(card.type) && card.type.includes("Creature")) ||
    /can be your commander/i.test(card.text)
  );
}

// Commander is singleton except basic lands and cards whose text says
// "a deck can have any number of cards named ..." (Relentless Rats etc.).
// These are the only cards allowed qty > 1 in a deck.
export function canHaveAnyNumber(card: MTGCard): boolean {
  return (
    card.type.includes("Basic Land") ||
    /a deck can have any number/i.test(card.text)
  );
}
