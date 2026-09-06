// One-time backfill of fields added to mta_cards after the original full
// ingest ran: produced_mana + price_usd (0003_card_extras.sql), and
// keywords/power/toughness/loyalty/edhrec_rank (0007_card_enrichment.sql,
// part of the corpus rebuild for retrieval quality). Re-streams Scryfall's
// oracle_cards and does a plain relational UPDATE per batch -- no
// embeddings, no pgvector writes, so this is much faster than a full
// re-ingest. Safe to re-run.
//
// Usage: npm run db:backfill-fields

import { pool } from "@/lib/db/pool";
import { getOracleCardsDownloadUri, streamOracleCards, toCardRow, type CardRow } from "./ingest-cards";

const BATCH_SIZE = 1000;

async function updateBatch(rows: CardRow[]): Promise<void> {
  if (rows.length === 0) return;
  // A multi-arg unnest() over a mix of 1D and 2D array params doesn't
  // reliably preserve the 2D shape per row (observed: it flattens
  // produced_mana to scalar text instead of text[]) -- an explicit
  // per-row VALUES list with its own ::text[] cast avoids that ambiguity.
  const values: unknown[] = [];
  const rowsSql = rows.map((row, i) => {
    const base = i * 8;
    values.push(
      row.oracle_id, row.produced_mana, row.price_usd,
      row.keywords, row.power, row.toughness, row.loyalty, row.edhrec_rank,
    );
    return `($${base + 1}::uuid, $${base + 2}::text[], $${base + 3}::numeric, ` +
      `$${base + 4}::text[], $${base + 5}::text, $${base + 6}::text, $${base + 7}::text, $${base + 8}::integer)`;
  });

  await pool.query(
    `UPDATE mta_cards AS m
     SET produced_mana = v.produced_mana,
         price_usd = v.price_usd,
         keywords = v.keywords,
         power = v.power,
         toughness = v.toughness,
         loyalty = v.loyalty,
         edhrec_rank = v.edhrec_rank
     FROM (VALUES ${rowsSql.join(",")})
       AS v(oracle_id, produced_mana, price_usd, keywords, power, toughness, loyalty, edhrec_rank)
     WHERE m.oracle_id = v.oracle_id`,
    values,
  );
}

async function main() {
  console.log("Fetching Scryfall bulk-data index...");
  const downloadUri = await getOracleCardsDownloadUri();
  console.log(`Streaming oracle_cards from ${downloadUri}...`);

  let batch: CardRow[] = [];
  let scanned = 0;
  let updated = 0;

  const flush = async () => {
    if (batch.length === 0) return;
    await updateBatch(batch);
    updated += batch.length;
    console.log(`Updated ${updated} (scanned ${scanned})`);
    batch = [];
  };

  for await (const card of streamOracleCards(downloadUri)) {
    scanned++;
    if (card.legalities?.commander === "not_legal") continue;
    const row = toCardRow(card);
    if (!row) continue;
    batch.push(row);
    if (batch.length >= BATCH_SIZE) await flush();
  }
  await flush();

  console.log(`Backfill complete. Scanned ${scanned}, updated ${updated}.`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
