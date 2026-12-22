import { pool } from "@/lib/db/pool";
import type { ManaColor } from "./types";

// Read-only queries against `combos`/`combo_cards` -- pre-existing tables
// in the shared `mtg` database, ingested by the legacy mtg-backend from
// Commander Spellbook. We don't own or write to these; only mta_*-prefixed
// tables and mtg_cards (the pgvector index) belong to this app.

export interface ComboResult {
  id: string;
  cardNames: string[];
  produces: string[];
  description: string;
  manaNeeded: string;
  colorIdentity: ManaColor[];
  popularity: number;
  missingCardName?: string;
  missingCardId?: string | null;
}

function parseJsonArray(text: string | null): string[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function isSubsetColorIdentity(comboIdentity: ManaColor[], deckIdentity: ManaColor[]): boolean {
  const deckSet = new Set(deckIdentity);
  return comboIdentity.every((c) => deckSet.has(c));
}

// Returns combos already fully assembled among ownedCardIds, and combos
// missing exactly one card (whose color identity still fits the deck).
export async function findCombosForDeck(
  ownedCardIds: string[],
  deckColorIdentity: ManaColor[],
  opts: { assembledLimit?: number; nearCompleteLimit?: number } = {},
): Promise<{ assembled: ComboResult[]; nearComplete: ComboResult[] }> {
  const assembledLimit = opts.assembledLimit ?? 5;
  const nearCompleteLimit = opts.nearCompleteLimit ?? 5;
  if (ownedCardIds.length === 0) return { assembled: [], nearComplete: [] };

  let candidates: {
    id: string;
    card_names: string | null;
    produces: string | null;
    description: string | null;
    mana_needed: string | null;
    color_identity: string | null;
    popularity: number | null;
  }[];
  try {
    // Use the precomputed combos.piece_count column instead of re-aggregating
    // combo_cards for every candidate combo (which timed out at >30s on 121k
    // combos / 430k combo_cards). Pick the top 300 IDs first so Postgres can
    // use covering index-only scans before fetching wide text columns.
    const res = await pool.query(
      `WITH combo_owned AS (
         SELECT combo_id, count(*) AS owned_pieces
         FROM combo_cards
         WHERE oracle_id = ANY($1::text[])
         GROUP BY combo_id
       ),
       matched AS (
         SELECT c.id, c.piece_count AS total_pieces, co.owned_pieces, c.popularity
         FROM combo_owned co
         JOIN combos c ON c.id = co.combo_id
         WHERE co.owned_pieces >= c.piece_count - 1
         ORDER BY c.popularity DESC
         LIMIT 300
       )
       SELECT c.id, c.card_names, c.produces, c.description, c.mana_needed, c.color_identity, c.popularity,
              m.total_pieces, m.owned_pieces
       FROM matched m
       JOIN combos c ON c.id = m.id
       ORDER BY m.popularity DESC`,
      [ownedCardIds],
    );
    candidates = res.rows;
  } catch (err) {
    if ((err as { code?: string })?.code === "42P01") {
      console.warn("[combos] legacy combos/combo_cards tables not present; skipping combo lookup");
      return { assembled: [], nearComplete: [] };
    }
    throw err;
  }
  if (candidates.length === 0) return { assembled: [], nearComplete: [] };

  const comboIds = candidates.map((r) => r.id);
  const { rows: pieces } = await pool.query(
    `SELECT combo_id, card_name, oracle_id FROM combo_cards WHERE combo_id = ANY($1::text[])`,
    [comboIds],
  );
  const piecesByCombo = new Map<string, { card_name: string; oracle_id: string | null }[]>();
  for (const p of pieces) {
    const list = piecesByCombo.get(p.combo_id) ?? [];
    list.push(p);
    piecesByCombo.set(p.combo_id, list);
  }

  const ownedSet = new Set(ownedCardIds);
  const assembled: ComboResult[] = [];
  const nearComplete: ComboResult[] = [];

  for (const row of candidates) {
    const colorIdentity = parseJsonArray(row.color_identity) as ManaColor[];
    if (!isSubsetColorIdentity(colorIdentity, deckColorIdentity)) continue;

    const comboPieces = piecesByCombo.get(row.id) ?? [];
    // A piece with no oracle_id can't be verified as owned -- treat it as
    // missing rather than risk a false "assembled" claim.
    const missing = comboPieces.filter((p) => !p.oracle_id || !ownedSet.has(p.oracle_id));

    const result: ComboResult = {
      id: row.id,
      cardNames: parseJsonArray(row.card_names),
      produces: parseJsonArray(row.produces),
      description: row.description ?? "",
      manaNeeded: row.mana_needed ?? "",
      colorIdentity,
      popularity: row.popularity ?? 0,
    };

    if (missing.length === 0) {
      assembled.push(result);
    } else if (missing.length === 1) {
      nearComplete.push({
        ...result,
        missingCardName: missing[0].card_name,
        missingCardId: missing[0].oracle_id,
      });
    }
  }

  return {
    assembled: assembled.slice(0, assembledLimit),
    nearComplete: nearComplete.slice(0, nearCompleteLimit),
  };
}

export interface CardComboSummary {
  description: string;
  produces: string[];
  cardNames: string[]; // the full combo, including the card this was looked up for
}

// Reverse lookup: every combo this specific card is a piece of, most
// popular first. Used as LLM-tagging context in scripts/enrich-cards-llm.ts
// -- a card's combo memberships are a strong signal for archetype tags
// (e.g. "combo-piece", "infinite-mana") that neither Scryfall's oracle
// tags nor raw oracle text capture on their own.
export async function getCombosForCard(oracleId: string, limit = 5): Promise<CardComboSummary[]> {
  try {
    const { rows } = await pool.query(
      `SELECT c.description, c.produces, c.card_names
       FROM combo_cards cc
       JOIN combos c ON c.id = cc.combo_id
       WHERE cc.oracle_id = $1
       ORDER BY c.popularity DESC
       LIMIT $2`,
      [oracleId, limit],
    );
    return rows.map((row) => ({
      description: row.description ?? "",
      produces: parseJsonArray(row.produces),
      cardNames: parseJsonArray(row.card_names),
    }));
  } catch (err) {
    if ((err as { code?: string })?.code === "42P01") {
      return [];
    }
    throw err;
  }
}
