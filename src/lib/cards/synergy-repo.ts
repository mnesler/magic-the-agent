import { pool } from "@/lib/db/pool";
import type { ManaColor, MTGCard } from "./types";

// EDHREC commander synergy data -- which cards the community actually plays
// with a given commander. Lazy-fetched: the first time anyone asks about a
// commander we pull its page JSON from json.edhrec.com, resolve card names
// to mta_cards oracle_ids, and cache rows in mta_commander_synergy (see
// db/migrations/0006). Later asks are pure Postgres reads.
//
// These endpoints are the JSON files EDHREC's own site loads -- publicly
// reachable but unofficial and unlicensed, so: identify ourselves with a
// User-Agent, fetch at most one page per commander per REFRESH window, and
// cache failures too (a commander with no EDHREC page must not trigger a
// network round trip on every question about them).

const EDHREC_BASE = "https://json.edhrec.com/pages/commanders";
const USER_AGENT = "MagicTheAgent/1.0 (+https://github.com/mnesler/magic-the-agent)";
const FETCH_TIMEOUT_MS = 15_000;
const REFRESH_OK_MS = 30 * 24 * 60 * 60 * 1000; // ok / not_found: monthly
const REFRESH_ERROR_MS = 60 * 60 * 1000; // transient error: hourly

// When a card appears in several EDHREC cardlists (a high-synergy creature
// is in both "highsynergycards" and "creatures"), keep the most informative
// category. Lower index wins; unlisted tags (type buckets) come after these,
// and "newcards" (recency, not synergy) loses to everything.
const CARDLIST_PRIORITY = ["highsynergycards", "topcards", "gamechangers"];

export type SynergyFetchStatus = "ok" | "not_found" | "error";

export interface CommanderSynergyCard {
  card: MTGCard;
  category: string;
  synergyScore: number; // EDHREC synergy (-1..1-ish): played more here than in comparable decks
  inclusionRate: number; // fraction of this commander's decks running the card
  numDecks: number;
}

export interface CommanderSynergyResult {
  status: SynergyFetchStatus;
  totalDecks: number | null; // EDHREC deck count for this commander
  results: CommanderSynergyCard[];
}

// EDHREC page slug: front face only for DFCs, diacritics stripped, any run
// of non-alphanumerics collapsed to a hyphen ("Atraxa, Praetors' Voice" ->
// "atraxa-praetors-voice").
export function edhrecSlug(commanderName: string): string {
  return commanderName
    .split(" // ")[0]
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

interface EdhrecCardView {
  name?: string;
  synergy?: number;
  num_decks?: number;
  potential_decks?: number;
}

interface EdhrecCardlist {
  tag?: string;
  cardviews?: EdhrecCardView[];
}

interface EdhrecPage {
  container?: {
    json_dict?: {
      cardlists?: EdhrecCardlist[];
      card?: { num_decks?: number };
    };
  };
}

interface ParsedSynergyRow {
  name: string;
  category: string;
  synergyScore: number;
  inclusionRate: number;
  numDecks: number;
}

function categoryRank(tag: string): number {
  const i = CARDLIST_PRIORITY.indexOf(tag);
  if (i !== -1) return i;
  return tag === "newcards" ? Number.MAX_SAFE_INTEGER : CARDLIST_PRIORITY.length;
}

// Extracts one row per unique card name from the page's cardlists.
function parseEdhrecPage(page: EdhrecPage | null | undefined): {
  rows: ParsedSynergyRow[];
  totalDecks: number | null;
} {
  const jsonDict = page?.container?.json_dict;
  const cardlists = Array.isArray(jsonDict?.cardlists) ? jsonDict.cardlists : [];
  const totalDecks: number | null = jsonDict?.card?.num_decks ?? null;

  const byName = new Map<string, ParsedSynergyRow>();
  const sorted = [...cardlists].sort((a, b) => categoryRank(a?.tag ?? "") - categoryRank(b?.tag ?? ""));
  for (const list of sorted) {
    const tag = typeof list?.tag === "string" ? list.tag : "unknown";
    const views = Array.isArray(list?.cardviews) ? list.cardviews : [];
    for (const view of views) {
      if (!view?.name || byName.has(view.name)) continue;
      const potential = view.potential_decks ?? 0;
      byName.set(view.name, {
        name: view.name,
        category: tag,
        synergyScore: view.synergy ?? 0,
        inclusionRate: potential > 0 ? (view.num_decks ?? 0) / potential : 0,
        numDecks: view.num_decks ?? 0,
      });
    }
  }
  return { rows: Array.from(byName.values()), totalDecks };
}

// Bulk name -> oracle_id resolution. split_part handles DFCs in one pass:
// EDHREC names cards by front face, mta_cards stores "Front // Back".
async function resolveNames(names: string[]): Promise<Map<string, string>> {
  if (names.length === 0) return new Map();
  const { rows } = await pool.query(
    `SELECT oracle_id, split_part(lower(name), ' // ', 1) AS front_face
     FROM mta_cards
     WHERE split_part(lower(name), ' // ', 1) = ANY($1::text[])`,
    [names.map((n) => n.toLowerCase())],
  );
  const map = new Map<string, string>();
  for (const row of rows) {
    // Ambiguous front faces (two cards sharing one) are vanishingly rare;
    // first match wins, matching resolveCardByName's conservatism in spirit.
    if (!map.has(row.front_face)) map.set(row.front_face, row.oracle_id);
  }
  return map;
}

async function recordFetch(
  commanderId: string,
  status: SynergyFetchStatus,
  totalDecks: number | null,
  unresolvedNames: string[],
): Promise<void> {
  await pool.query(
    `INSERT INTO mta_commander_synergy_fetches (commander_oracle_id, fetched_at, status, total_decks, unresolved_names)
     VALUES ($1, now(), $2, $3, $4)
     ON CONFLICT (commander_oracle_id) DO UPDATE SET
       fetched_at = now(), status = EXCLUDED.status,
       total_decks = EXCLUDED.total_decks, unresolved_names = EXCLUDED.unresolved_names`,
    [commanderId, status, totalDecks, unresolvedNames],
  );
}

interface FetchFreshResult {
  status: SynergyFetchStatus;
  totalDecks: number | null;
}

// Per-commander in-flight deduplication: concurrent requests (or same-turn
// model retries) for an uncached commander share one EDHREC HTTP request and
// one Postgres transaction instead of racing DELETE + INSERT.
const inFlightFetches = new Map<string, Promise<FetchFreshResult>>();

async function fetchAndStore(commander: MTGCard): Promise<FetchFreshResult> {
  let page: EdhrecPage;
  try {
    const res = await fetch(`${EDHREC_BASE}/${edhrecSlug(commander.name)}.json`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status === 404) {
      await recordFetch(commander.id, "not_found", null, []);
      return { status: "not_found", totalDecks: null };
    }
    if (!res.ok) throw new Error(`EDHREC responded ${res.status}`);
    page = (await res.json()) as EdhrecPage;
  } catch (err) {
    console.warn(`[synergy] EDHREC fetch failed for ${commander.name}:`, err);
    await recordFetch(commander.id, "error", null, []);
    return { status: "error", totalDecks: null };
  }

  const { rows, totalDecks } = parseEdhrecPage(page);
  const idByFrontFace = await resolveNames(rows.map((r) => r.name));

  const resolved: (ParsedSynergyRow & { oracleId: string })[] = [];
  const unresolved: string[] = [];
  const seenIds = new Set<string>();
  for (const row of rows) {
    const oracleId = idByFrontFace.get(row.name.split(" // ")[0].toLowerCase());
    if (!oracleId || seenIds.has(oracleId)) {
      if (!oracleId) unresolved.push(row.name);
      continue;
    }
    seenIds.add(oracleId);
    resolved.push({ ...row, oracleId });
  }

  // Replace-don't-merge: a refresh must also drop cards EDHREC no longer
  // lists, so delete + insert in one transaction (serialized per commander
  // via advisory lock as cross-instance defense in addition to inFlightFetches).
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`synergy:${commander.id}`]);
    await client.query(`DELETE FROM mta_commander_synergy WHERE commander_oracle_id = $1`, [
      commander.id,
    ]);
    if (resolved.length > 0) {
      const values: unknown[] = [];
      const placeholders = resolved.map((r, i) => {
        values.push(commander.id, r.oracleId, r.category, r.synergyScore, r.inclusionRate, r.numDecks);
        const base = i * 6;
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6})`;
      });
      await client.query(
        `INSERT INTO mta_commander_synergy
           (commander_oracle_id, card_oracle_id, category, synergy_score, inclusion_rate, num_decks)
         VALUES ${placeholders.join(",")}
         ON CONFLICT (commander_oracle_id, card_oracle_id) DO UPDATE SET
           category = EXCLUDED.category,
           synergy_score = EXCLUDED.synergy_score,
           inclusion_rate = EXCLUDED.inclusion_rate,
           num_decks = EXCLUDED.num_decks`,
        values,
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  await recordFetch(commander.id, "ok", totalDecks, unresolved);
  return { status: "ok", totalDecks };
}

async function ensureFreshWithMeta(commander: MTGCard): Promise<FetchFreshResult> {
  const { rows } = await pool.query(
    `SELECT status, fetched_at, total_decks FROM mta_commander_synergy_fetches
     WHERE commander_oracle_id = $1`,
    [commander.id],
  );
  const fetchRow = rows[0];
  const ageMs = fetchRow ? Date.now() - new Date(fetchRow.fetched_at).getTime() : Infinity;
  const isFresh = fetchRow
    ? ageMs < (fetchRow.status === "error" ? REFRESH_ERROR_MS : REFRESH_OK_MS)
    : false;
  if (isFresh) {
    return {
      status: fetchRow.status as SynergyFetchStatus,
      totalDecks: fetchRow.total_decks ?? null,
    };
  }

  let promise = inFlightFetches.get(commander.id);
  if (!promise) {
    promise = fetchAndStore(commander).finally(() => {
      inFlightFetches.delete(commander.id);
    });
    inFlightFetches.set(commander.id, promise);
  }
  return promise;
}

// Fetch-if-stale without reading results -- shared by getCommanderSynergies
// and callers that only need scores to exist (suggest-cards' blended
// ranking). Never throws on network trouble; returns the fetch status.
export async function ensureCommanderSynergiesFresh(
  commander: MTGCard,
): Promise<SynergyFetchStatus> {
  const { status } = await ensureFreshWithMeta(commander);
  return status;
}

// Bulk score lookup for a known candidate set -- suggest-cards re-ranking.
// Callers should ensureCommanderSynergiesFresh first; this is a pure read.
// Partner decks pass both commander ids; a card charting under both keeps
// its best numbers.
export async function getSynergyScores(
  commanderIds: string[],
  cardIds: string[],
): Promise<Map<string, { synergyScore: number; inclusionRate: number }>> {
  if (commanderIds.length === 0 || cardIds.length === 0) return new Map();
  const { rows } = await pool.query(
    `SELECT card_oracle_id, max(synergy_score) AS synergy_score, max(inclusion_rate) AS inclusion_rate
     FROM mta_commander_synergy
     WHERE commander_oracle_id = ANY($1::uuid[]) AND card_oracle_id = ANY($2::uuid[])
     GROUP BY card_oracle_id`,
    [commanderIds, cardIds],
  );
  const map = new Map<string, { synergyScore: number; inclusionRate: number }>();
  for (const row of rows) {
    map.set(row.card_oracle_id, {
      synergyScore: Number(row.synergy_score),
      inclusionRate: Number(row.inclusion_rate),
    });
  }
  return map;
}

// Fetch-if-stale, then read in a single JOIN query (selecting mta_cards
// fields directly instead of issuing a second getCardsByIds round trip).
export async function getCommanderSynergies(
  commander: MTGCard,
  opts: { excludeIds?: string[]; limit?: number } = {},
): Promise<CommanderSynergyResult> {
  const limit = opts.limit ?? 20;
  const { status, totalDecks } = await ensureFreshWithMeta(commander);

  const excludeIds = opts.excludeIds ?? [];
  // Basic lands chart on EDHREC's land lists but are never a useful
  // "works with your commander" answer.
  const { rows } = await pool.query(
    `SELECT s.category, s.synergy_score, s.inclusion_rate, s.num_decks,
            c.oracle_id, c.name, c.mana_cost, c.cmc, c.colors, c.color_identity,
            c.type_line, c.rarity, c.oracle_text, c.image_url, c.produced_mana, c.price_usd
     FROM mta_commander_synergy s
     JOIN mta_cards c ON c.oracle_id = s.card_oracle_id
     WHERE s.commander_oracle_id = $1
       AND NOT (s.card_oracle_id = ANY($2::uuid[]))
       AND c.type_line NOT LIKE 'Basic Land%'
     ORDER BY s.synergy_score DESC
     LIMIT $3`,
    [commander.id, excludeIds, limit],
  );

  const results: CommanderSynergyCard[] = rows.map((row) => ({
    card: {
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
      priceUsd:
        row.price_usd !== null && row.price_usd !== undefined ? Number(row.price_usd) : null,
    },
    category: row.category,
    synergyScore: Number(row.synergy_score),
    inclusionRate: Number(row.inclusion_rate),
    numDecks: Number(row.num_decks),
  }));

  return { status, totalDecks, results };
}

export interface CardCommanderPairing {
  commanderName: string;
  synergyScore: number;
  inclusionRate: number;
}

// Reverse lookup: for a given (non-commander) card, which commanders play
// it most, most-synergistic first. Used as LLM-tagging context in
// scripts/enrich-cards-llm.ts -- e.g. a card charting high with
// sacrifice-heavy commanders is a strong signal for an "aristocrats" tag
// that neither Scryfall's oracle tags nor raw oracle text capture.
export async function getTopCommandersForCard(
  cardOracleId: string,
  limit = 5,
): Promise<CardCommanderPairing[]> {
  const { rows } = await pool.query(
    `SELECT c.name, s.synergy_score, s.inclusion_rate
     FROM mta_commander_synergy s
     JOIN mta_cards c ON c.oracle_id = s.commander_oracle_id
     WHERE s.card_oracle_id = $1
     ORDER BY s.synergy_score DESC
     LIMIT $2`,
    [cardOracleId, limit],
  );
  return rows.map((row) => ({
    commanderName: row.name,
    synergyScore: Number(row.synergy_score),
    inclusionRate: Number(row.inclusion_rate),
  }));
}
