// Fetches Scryfall's oracle_cards bulk data (one row per unique card,
// served as gzipped JSON Lines), filters to Commander-legal, upserts into
// mta_cards, and embeds+upserts each card into the mtg_cards pgvector
// index. Safe to re-run (see db/migrations/0002_cards.sql and
// src/lib/mastra/vector.ts for why both the relational upsert and the
// vector upsert are idempotent).
//
// Exports its Scryfall-fetching helpers for reuse by
// scripts/backfill-card-fields.ts, which needs the same parsing without
// the (expensive) embedding step -- main() only runs when this file is
// executed directly, not when imported.
//
// Usage: npm run db:ingest [-- --limit=200]

import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import readline from "node:readline";
import { pool } from "@/lib/db/pool";
import { ensureCardsIndex, vectorStore, CARDS_INDEX_NAME } from "@/lib/mastra/vector";
import { embedTexts } from "@/lib/embeddings/openrouter-embed";

const BULK_DATA_URL = "https://api.scryfall.com/bulk-data";
const BATCH_SIZE = 500;
const USER_AGENT = "MagicTheAgent/1.0 (+https://github.com/magic-the-agent)";

export interface ScryfallFace {
  mana_cost?: string;
  type_line?: string;
  oracle_text?: string;
  colors?: string[];
  image_uris?: { normal?: string };
  power?: string;
  toughness?: string;
  loyalty?: string;
}

export interface ScryfallCard {
  oracle_id: string;
  name: string;
  mana_cost?: string;
  cmc?: number;
  colors?: string[];
  color_identity?: string[];
  type_line?: string;
  oracle_text?: string;
  rarity?: string;
  image_uris?: { normal?: string };
  card_faces?: ScryfallFace[];
  legalities?: { commander?: string };
  produced_mana?: string[];
  prices?: { usd?: string | null; usd_foil?: string | null };
  keywords?: string[];
  power?: string;
  toughness?: string;
  loyalty?: string;
  edhrec_rank?: number;
}

export interface CardRow {
  oracle_id: string;
  name: string;
  mana_cost: string;
  cmc: number;
  colors: string[];
  color_identity: string[];
  type_line: string;
  oracle_text: string;
  rarity: string;
  image_url: string | null;
  is_commander_eligible: boolean;
  produced_mana: string[];
  price_usd: string | null;
  keywords: string[];
  power: string | null;
  toughness: string | null;
  loyalty: string | null;
  edhrec_rank: number | null;
}

function parseArgs() {
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  return { limit: limitArg ? Number(limitArg.split("=")[1]) : undefined };
}

async function fetchJson(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`GET ${url} failed: ${res.status} ${await res.text().catch(() => "")}`);
  }
  return res.json();
}

export async function getOracleCardsDownloadUri(): Promise<string> {
  const { data } = await fetchJson(BULK_DATA_URL);
  const entry = data.find((d: any) => d.type === "oracle_cards");
  if (!entry?.jsonl_download_uri) {
    throw new Error("No oracle_cards jsonl_download_uri found in bulk-data response");
  }
  return entry.jsonl_download_uri;
}

// Scryfall serves oracle_cards as gzip-compressed JSON Lines (one card
// object per line), not a single JSON array -- stream-decompress and parse
// line by line rather than buffering the whole (~150-200MB uncompressed)
// file in memory.
export async function* streamOracleCards(url: string): AsyncGenerator<ScryfallCard> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok || !res.body) {
    throw new Error(`GET ${url} failed: ${res.status}`);
  }
  const nodeStream = Readable.fromWeb(res.body as any);
  const rl = readline.createInterface({
    input: nodeStream.pipe(createGunzip()),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    const trimmed = line.trim().replace(/,$/, "");
    if (!trimmed || trimmed === "[" || trimmed === "]") continue;
    yield JSON.parse(trimmed);
  }
}

export function normalizeRarity(rarity: string | undefined): string {
  if (rarity === "special" || rarity === "bonus") return "rare";
  return rarity ?? "common";
}

export function toCardRow(card: ScryfallCard): CardRow | null {
  if (!card.oracle_id || !card.name) return null;

  const face = card.card_faces?.[0];
  const manaCost = card.mana_cost ?? face?.mana_cost ?? "";
  const typeLine = card.type_line ?? face?.type_line ?? "";
  const oracleText =
    card.oracle_text ??
    card.card_faces
      ?.map((f) => f.oracle_text)
      .filter(Boolean)
      .join("\n // \n") ??
    "";
  const imageUrl = card.image_uris?.normal ?? face?.image_uris?.normal ?? null;
  const colors = card.colors ?? face?.colors ?? [];
  const priceUsd = card.prices?.usd ?? card.prices?.usd_foil ?? null;

  return {
    oracle_id: card.oracle_id,
    name: card.name,
    mana_cost: manaCost,
    cmc: card.cmc ?? 0,
    colors,
    color_identity: card.color_identity ?? [],
    type_line: typeLine,
    oracle_text: oracleText,
    rarity: normalizeRarity(card.rarity),
    image_url: imageUrl,
    // MUST stay semantically identical to isCommanderEligible() in
    // src/lib/cards/card-repo.ts and db/migrations/0005.
    is_commander_eligible:
      (/^Legendary\b/.test(typeLine) && typeLine.includes("Creature")) ||
      /can be your commander/i.test(oracleText),
    produced_mana: card.produced_mana ?? [],
    price_usd: priceUsd,
    keywords: card.keywords ?? [],
    power: card.power ?? face?.power ?? null,
    toughness: card.toughness ?? face?.toughness ?? null,
    loyalty: card.loyalty ?? face?.loyalty ?? null,
    edhrec_rank: card.edhrec_rank ?? null,
  };
}

async function upsertCardsBatch(rows: CardRow[]): Promise<void> {
  if (rows.length === 0) return;
  const cols = [
    "oracle_id", "name", "mana_cost", "cmc", "colors", "color_identity",
    "type_line", "oracle_text", "rarity", "image_url", "is_commander_eligible",
    "produced_mana", "price_usd", "keywords", "power", "toughness", "loyalty",
    "edhrec_rank", "updated_at",
  ];
  const values: unknown[] = [];
  const placeholders = rows.map((row, i) => {
    const base = i * cols.length;
    values.push(
      row.oracle_id, row.name, row.mana_cost, row.cmc, row.colors, row.color_identity,
      row.type_line, row.oracle_text, row.rarity, row.image_url, row.is_commander_eligible,
      row.produced_mana, row.price_usd, row.keywords, row.power, row.toughness, row.loyalty,
      row.edhrec_rank, new Date(),
    );
    return `(${cols.map((_, j) => `$${base + j + 1}`).join(",")})`;
  });

  await pool.query(
    `INSERT INTO mta_cards (${cols.join(",")}) VALUES ${placeholders.join(",")}
     ON CONFLICT (oracle_id) DO UPDATE SET
       name = EXCLUDED.name,
       mana_cost = EXCLUDED.mana_cost,
       cmc = EXCLUDED.cmc,
       colors = EXCLUDED.colors,
       color_identity = EXCLUDED.color_identity,
       type_line = EXCLUDED.type_line,
       oracle_text = EXCLUDED.oracle_text,
       rarity = EXCLUDED.rarity,
       image_url = EXCLUDED.image_url,
       is_commander_eligible = EXCLUDED.is_commander_eligible,
       produced_mana = EXCLUDED.produced_mana,
       price_usd = EXCLUDED.price_usd,
       keywords = EXCLUDED.keywords,
       power = EXCLUDED.power,
       toughness = EXCLUDED.toughness,
       loyalty = EXCLUDED.loyalty,
       edhrec_rank = EXCLUDED.edhrec_rank,
       updated_at = EXCLUDED.updated_at`,
    values,
  );
}

async function embedAndUpsertBatch(rows: CardRow[]): Promise<void> {
  if (rows.length === 0) return;
  // Deliberately excludes r.name: including it made short queries match by
  // literal name-substring instead of real semantics (query "ramp" ranked
  // "Rampaging Raptor" over Sol Ring, whose oracle text shares no words
  // with "ramp" at all). See scripts/backfill-card-embeddings.ts for the
  // one-time re-embed of cards ingested before this fix.
  const texts = rows.map((r) => `${r.type_line}\n${r.oracle_text}`);
  const vectors = await embedTexts(texts);
  await vectorStore.upsert({
    indexName: CARDS_INDEX_NAME,
    ids: rows.map((r) => r.oracle_id),
    vectors,
    metadata: rows.map((r) => ({ name: r.name })),
  });
}

async function main() {
  const { limit } = parseArgs();

  console.log("Fetching Scryfall bulk-data index...");
  const downloadUri = await getOracleCardsDownloadUri();
  console.log(`Streaming oracle_cards from ${downloadUri}...`);

  console.log("Ensuring pgvector index exists...");
  await ensureCardsIndex();

  // Resume support: the Scryfall stream can drop mid-download on a long-
  // lived connection (observed after ~2h). Every batch commits immediately
  // (see upsertCardsBatch/embedAndUpsertBatch below), so a re-run just
  // needs to skip cards already present -- avoiding a full re-embed of
  // everything already done.
  console.log("Loading already-ingested card ids for resume support...");
  const { rows: existingRows } = await pool.query(`SELECT oracle_id FROM mta_cards`);
  const existingIds = new Set<string>(existingRows.map((r) => r.oracle_id));
  console.log(`${existingIds.size} cards already ingested; will skip re-embedding those.`);

  let batch: CardRow[] = [];
  let scanned = 0;
  let processed = 0;
  let skipped = 0;

  const flush = async () => {
    if (batch.length === 0) return;
    await upsertCardsBatch(batch);
    await embedAndUpsertBatch(batch);
    processed += batch.length;
    console.log(`Processed ${processed}${limit ? `/${limit}` : ""} (scanned ${scanned}, skipped ${skipped})`);
    batch = [];
  };

  for await (const card of streamOracleCards(downloadUri)) {
    scanned++;
    if (card.legalities?.commander === "not_legal") continue;
    const row = toCardRow(card);
    if (row && existingIds.has(row.oracle_id)) {
      skipped++;
      continue;
    }
    if (!row) continue;

    batch.push(row);
    if (batch.length >= BATCH_SIZE) await flush();
    if (limit && processed + batch.length >= limit) {
      batch = batch.slice(0, limit - processed);
      break;
    }
  }
  await flush();

  console.log(`Ingest complete. Scanned ${scanned}, ingested ${processed}, skipped (already done) ${skipped}.`);
  await pool.end();
}

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMainModule) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
