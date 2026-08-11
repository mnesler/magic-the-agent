// One-time remap of pre-Phase-2 mta_deck_cards.card_id values (Phase 1's
// ad-hoc slugs) to real Scryfall oracle_ids, now that mta_cards is
// populated. Run once, after `npm run db:ingest`, before deploying the
// Phase 2 app code. Safe to re-run -- rows already holding a UUID are
// left untouched.
//
// Usage: npm run db:remap-decks

import { pool } from "@/lib/db/pool";
import { getCardByName } from "@/lib/cards/card-repo";

// The full Phase 1 mock pool's slug -> real card name mapping.
const SLUG_TO_NAME: Record<string, string> = {
  "sol-ring": "Sol Ring",
  ctc: "Chrome Mox",
  "mana-crypt": "Mana Crypt",
  "smothering-tithe": "Smothering Tithe",
  rhystic: "Rhystic Study",
  cyclonic: "Cyclonic Rift",
  dockside: "Dockside Extortionist",
  esper: "Esper Sentinel",
  mystic: "Mystical Tutor",
  vampiric: "Vampiric Tutor",
  atraxa: "Atraxa, Praetors' Voice",
  korvold: "Korvold, Fae-Cursed King",
  thrasios: "Thrasios, Triton Hero",
  "vial-smasher": "Vial Smasher the Fierce",
  kenrith: "Kenrith, the Returned King",
  prosper: "Prosper, Tome-Bound",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main() {
  console.log("Rejecting any stale pending proposals...");
  const { rowCount: rejectedCount } = await pool.query(
    `UPDATE mta_deck_change_proposals SET status = 'rejected', resolved_at = now()
     WHERE status = 'pending'`,
  );
  console.log(`Rejected ${rejectedCount ?? 0} pending proposal(s).`);

  const { rows } = await pool.query(
    `SELECT DISTINCT card_id FROM mta_deck_cards WHERE card_id !~ $1`,
    [UUID_RE.source],
  );
  console.log(`Found ${rows.length} non-UUID card_id value(s) to remap.`);

  for (const row of rows) {
    const slug: string = row.card_id;
    const name = SLUG_TO_NAME[slug];
    if (!name) {
      console.warn(`No known name for slug "${slug}" -- skipping (rows referencing it will fail to load).`);
      continue;
    }
    const card = await getCardByName(name);
    if (!card) {
      console.warn(`"${name}" (slug "${slug}") not found in mta_cards -- skipping.`);
      continue;
    }
    const { rowCount } = await pool.query(
      `UPDATE mta_deck_cards SET card_id = $1 WHERE card_id = $2`,
      [card.id, slug],
    );
    console.log(`Remapped "${slug}" -> "${name}" (${card.id}) on ${rowCount} row(s).`);
  }

  console.log("Remap complete.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
