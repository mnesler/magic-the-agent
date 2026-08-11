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
  return rows.length > 0 ? rowToCard(rows[0]) : null;
}

// Prefix matches rank first, then alphabetical -- for lookup-card.
export async function searchCardsByName(query: string, limit = 5): Promise<MTGCard[]> {
  const { rows } = await pool.query(
    `SELECT * FROM mta_cards
     WHERE name ILIKE '%' || $1 || '%'
     ORDER BY (name ILIKE $1 || '%') DESC, name
     LIMIT $2`,
    [query, limit],
  );
  return rows.map(rowToCard);
}

// Plain name search, not vector search -- users picking a commander almost
// always know (part of) the name, and this is far cheaper than embedding
// every keystroke. Used by the deck-creation commander picker.
export async function searchCommanderCandidates(
  query: string,
  limit = 20,
): Promise<MTGCard[]> {
  const { rows } = await pool.query(
    `SELECT * FROM mta_cards
     WHERE is_commander_eligible AND name ILIKE '%' || $1 || '%'
     ORDER BY (name ILIKE $1 || '%') DESC, name
     LIMIT $2`,
    [query, limit],
  );
  return rows.map(rowToCard);
}

// The real RAG search: embeds the query, vector-searches mtg_cards, hydrates
// full rows from Postgres, then filters by color identity / exclusions in
// JS (the vector filter DSL has no subset/containment operator, so this
// can't be pushed into the vector query itself -- over-fetch instead).
export async function searchCardsByText(
  query: string,
  opts: { colorIdentity?: ManaColor[]; excludeIds?: string[]; limit?: number } = {},
): Promise<(MTGCard & { score: number })[]> {
  const limit = opts.limit ?? 6;
  const [queryVector] = await embedTexts([query]);
  const results = await vectorStore.query({
    indexName: CARDS_INDEX_NAME,
    queryVector,
    topK: Math.max(limit * 5, 30),
  });
  if (results.length === 0) return [];

  const excludeSet = new Set(opts.excludeIds ?? []);
  const identitySet = opts.colorIdentity ? new Set(opts.colorIdentity) : null;
  const cardMap = await getCardsByIds(results.map((r) => r.id));

  const scored: (MTGCard & { score: number })[] = [];
  for (const result of results) {
    const card = cardMap.get(result.id);
    if (!card) continue;
    if (excludeSet.has(card.id)) continue;
    if (identitySet && !card.colorIdentity.every((c) => identitySet.has(c))) continue;
    scored.push({ ...card, score: result.score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export function isCommanderEligible(card: MTGCard): boolean {
  return /^Legendary (Creature|Planeswalker)/.test(card.type);
}
