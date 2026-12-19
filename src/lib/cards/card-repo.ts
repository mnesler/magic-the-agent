import type { PoolClient } from "pg";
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

export async function getCardById(
  oracleId: string,
  client: PoolClient | typeof pool = pool,
): Promise<MTGCard | null> {
  const { rows } = await client.query(`SELECT * FROM mta_cards WHERE oracle_id = $1`, [
    oracleId,
  ]);
  return rows.length > 0 ? rowToCard(rows[0]) : null;
}

// Batch lookup -- avoids N+1 queries when hydrating a list of card ids
// (deck cards, proposal adds/removes, vector search results).
export async function getCardsByIds(
  oracleIds: string[],
  client: PoolClient | typeof pool = pool,
): Promise<Map<string, MTGCard>> {
  const uniqueIds = Array.from(new Set(oracleIds));
  if (uniqueIds.length === 0) return new Map();
  const { rows } = await client.query(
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

// Batch name -> card resolution (exact lowercase match, plus unambiguous DFC
// front-face fallback). Accepts an optional PoolClient so callers already
// inside a transaction stay on that single connection instead of checking
// out a second connection from `pool` (which risks pool-starvation deadlock).
export async function getCardsByNames(
  names: string[],
  client: PoolClient | typeof pool = pool,
): Promise<Map<string, MTGCard>> {
  const lowered = Array.from(new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean)));
  if (lowered.length === 0) return new Map();

  const { rows } = await client.query(
    `SELECT * FROM mta_cards WHERE lower(name) = ANY($1::text[])`,
    [lowered],
  );
  const map = new Map<string, MTGCard>();
  for (const row of rows) {
    const card = rowToCard(row);
    map.set(card.name.toLowerCase(), card);
  }

  const missing = lowered.filter((n) => !map.has(n));
  if (missing.length > 0) {
    const { rows: dfcRows } = await client.query(
      `SELECT *, split_part(lower(name), ' // ', 1) AS front_face
       FROM mta_cards
       WHERE split_part(lower(name), ' // ', 1) = ANY($1::text[])`,
      [missing],
    );
    const byFront = new Map<string, MTGCard[]>();
    for (const row of dfcRows) {
      const front = row.front_face as string;
      const list = byFront.get(front) ?? [];
      list.push(rowToCard(row));
      byFront.set(front, list);
    }
    for (const [front, matches] of byFront) {
      if (matches.length === 1 && !map.has(front)) {
        map.set(front, matches[0]);
      }
    }
  }

  return map;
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

// Normalizes free text into the lowercase-hyphenated shape both tag
// sources use (Scryfall's oracle_tags slugs, and the LLM enrichment
// prompt's instructed format) -- so a tagHint like "Board Wipe" or
// "board_wipe" still matches "board-wipe". (No singularization: a plural
// like "Board Wipes" will NOT match -- the Goop prompt instructs exact
// singular slugs, and unknown tags are ignored gracefully.)
function normalizeTagSlug(tag: string): string {
  return tag.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

// True if a tag slug actually exists in either tag source -- callers
// (suggest-cards' tagHint) must check this before trusting agent-supplied
// input, since nothing stops the model from inventing a plausible-looking
// slug.
export async function isKnownTag(tag: string): Promise<boolean> {
  const slug = normalizeTagSlug(tag);
  const { rows } = await pool.query(
    `SELECT 1 FROM mta_card_tags WHERE tag_slug = $1
     UNION
     SELECT 1 FROM mta_card_enrichment WHERE $1 = ANY(functional_tags)
     LIMIT 1`,
    [slug],
  );
  return rows.length > 0;
}

// Structured, deterministic card lookup by functional tag -- the
// complement to searchCardsByText's fuzzy vector search. Unions Scryfall's
// crowdsourced mechanical tags (mta_card_tags) with the LLM-generated
// archetype tags (mta_card_enrichment.functional_tags), so a known
// category like "ramp" or "stax" doesn't depend on embedding quality at
// all. Ranked primarily by Scryfall's edhrec_rank (lower = more played) so
// iconic examples surface first -- tag weight is only a tiebreak, NOT the
// primary sort: an early version led with weight and let LLM-tag matches
// (a flat mid-tier weight) bury genuine Scryfall "median"-weight staples
// like Smothering Tithe/Ancient Tomb under obscure cards that merely
// happened to get tagged first.
export async function searchCardsByTag(
  tag: string,
  opts: {
    colorIdentity?: ManaColor[];
    excludeIds?: string[];
    limit?: number;
    maxPriceUsd?: number;
  } = {},
): Promise<MTGCard[]> {
  const slug = normalizeTagSlug(tag);
  const limit = opts.limit ?? 12;
  const excludeIds = opts.excludeIds ?? [];

  const { rows } = await pool.query(
    `WITH matches AS (
       SELECT oracle_id,
         CASE weight WHEN 'very_strong' THEN 3 WHEN 'strong' THEN 2 ELSE 1 END AS weight_rank
       FROM mta_card_tags WHERE tag_slug = $1
       UNION ALL
       SELECT oracle_id, 2 AS weight_rank
       FROM mta_card_enrichment WHERE $1 = ANY(functional_tags)
     ),
     ranked AS (
       SELECT oracle_id, MAX(weight_rank) AS weight_rank FROM matches GROUP BY oracle_id
     )
     SELECT c.*
     FROM ranked r
     JOIN mta_cards c ON c.oracle_id = r.oracle_id
     WHERE NOT (c.oracle_id = ANY($2::uuid[]))
       AND ($3::text[] IS NULL OR c.color_identity <@ $3::text[])
       AND ($4::numeric IS NULL OR c.type_line LIKE 'Basic Land%' OR c.price_usd <= $4::numeric)
     ORDER BY c.edhrec_rank ASC NULLS LAST, r.weight_rank DESC
     LIMIT $5`,
    [slug, excludeIds, opts.colorIdentity ?? null, opts.maxPriceUsd ?? null, limit],
  );
  return rows.map(rowToCard);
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
