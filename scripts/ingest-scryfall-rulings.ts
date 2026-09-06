// Ingests Scryfall's official "rulings" bulk dataset into mta_card_rulings
// -- part of the corpus rebuild for retrieval quality (see
// db/migrations/0007_card_enrichment.sql and
// .claude/plans/reflective-plotting-brooks.md). Same streaming-gzip
// pattern as streamOracleCards in scripts/ingest-cards.ts. Rulings for
// oracle_ids not present in mta_cards (not Commander-legal, so never
// ingested) are skipped. Truncate-and-reload each run rather than upsert:
// rulings have no stable natural key from Scryfall, and a full reload is
// cheap (~5MB compressed, one pass).
//
// Usage: npx tsx scripts/ingest-scryfall-rulings.ts

import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import readline from "node:readline";
import { pool } from "@/lib/db/pool";

const BULK_DATA_URL = "https://api.scryfall.com/bulk-data";
const USER_AGENT = "MagicTheAgent/1.0 (+https://github.com/magic-the-agent)";
const BATCH_SIZE = 1000;

interface ScryfallRuling {
  oracle_id: string;
  published_at?: string;
  comment: string;
}

async function getRulingsDownloadUri(): Promise<string> {
  const res = await fetch(BULK_DATA_URL, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`GET ${BULK_DATA_URL} failed: ${res.status}`);
  const { data } = await res.json();
  const entry = data.find((d: any) => d.type === "rulings");
  if (!entry?.jsonl_download_uri) {
    throw new Error("No rulings jsonl_download_uri found in bulk-data response");
  }
  return entry.jsonl_download_uri;
}

async function* streamRulings(url: string): AsyncGenerator<ScryfallRuling> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
  });
  if (!res.ok || !res.body) throw new Error(`GET ${url} failed: ${res.status}`);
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

async function insertBatch(rows: ScryfallRuling[], knownIds: Set<string>): Promise<number> {
  const filtered = rows.filter((r) => knownIds.has(r.oracle_id));
  if (filtered.length === 0) return 0;

  const values: unknown[] = [];
  const placeholders = filtered.map((r, i) => {
    const base = i * 3;
    values.push(r.oracle_id, r.published_at ?? null, r.comment);
    return `($${base + 1}::uuid, $${base + 2}::date, $${base + 3})`;
  });

  await pool.query(
    `INSERT INTO mta_card_rulings (oracle_id, published_at, comment) VALUES ${placeholders.join(",")}`,
    values,
  );
  return filtered.length;
}

async function main() {
  console.log("Loading known oracle_ids from mta_cards...");
  const { rows: cardRows } = await pool.query(`SELECT oracle_id FROM mta_cards`);
  const knownIds = new Set<string>(cardRows.map((r) => r.oracle_id));
  console.log(`${knownIds.size} known cards.`);

  console.log("Fetching Scryfall bulk-data index...");
  const downloadUri = await getRulingsDownloadUri();
  console.log(`Streaming rulings from ${downloadUri}...`);

  console.log("Clearing existing mta_card_rulings for a clean reload...");
  await pool.query(`TRUNCATE mta_card_rulings`);

  let batch: ScryfallRuling[] = [];
  let scanned = 0;
  let inserted = 0;

  const flush = async () => {
    if (batch.length === 0) return;
    inserted += await insertBatch(batch, knownIds);
    console.log(`Inserted ${inserted} (scanned ${scanned})`);
    batch = [];
  };

  for await (const ruling of streamRulings(downloadUri)) {
    scanned++;
    if (!ruling.oracle_id || !ruling.comment) continue;
    batch.push(ruling);
    if (batch.length >= BATCH_SIZE) await flush();
  }
  await flush();

  console.log(`Rulings ingest complete. Scanned ${scanned}, inserted ${inserted}.`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
