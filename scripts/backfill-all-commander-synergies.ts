// Bulk EDHREC commander synergy pull -- part of the corpus rebuild (see
// .claude/plans/reflective-plotting-brooks.md). Phase 1 of the synergy
// feature fetched a commander's EDHREC page lazily, on the first user ask.
// This loops every commander-eligible card in mta_cards through the same
// fetch-if-stale helper (src/lib/cards/synergy-repo.ts), so
// mta_commander_synergy is populated for every commander up front --
// needed as LLM-tagging context (a card's own top commander pairings) for
// every card, not just ones users have already asked about.
//
// Explicitly accepted bigger footprint against EDHREC's unofficial JSON
// endpoints (Maxwell's call, see the plan) -- rate-limited to be polite.
// Resumable for free: ensureCommanderSynergiesFresh skips anything fetched
// within the last 30 days (or the last hour if its last attempt errored).
//
// Usage: npx tsx scripts/backfill-all-commander-synergies.ts

import { pool } from "@/lib/db/pool";
import { ensureCommanderSynergiesFresh } from "@/lib/cards/synergy-repo";
import { getCardsByIds } from "@/lib/cards/card-repo";

const DELAY_MS = 400; // ~2.5 req/sec sustained -- polite for an unofficial endpoint

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const { rows } = await pool.query(
    `SELECT oracle_id, name FROM mta_cards WHERE is_commander_eligible ORDER BY name`,
  );
  const cardMap = await getCardsByIds(rows.map((r) => r.oracle_id));
  const commanders = rows.map((r) => cardMap.get(r.oracle_id)).filter((c) => c !== undefined);
  console.log(`${commanders.length} commander-eligible cards to process.`);

  const counts: Record<string, number> = { ok: 0, not_found: 0, error: 0 };
  for (let i = 0; i < commanders.length; i++) {
    const commander = commanders[i];
    try {
      const status = await ensureCommanderSynergiesFresh(commander);
      counts[status] = (counts[status] ?? 0) + 1;
    } catch (err) {
      counts.error++;
      console.warn(`  [${i + 1}/${commanders.length}] ${commander.name}: threw`, err);
    }
    if ((i + 1) % 100 === 0 || i === commanders.length - 1) {
      console.log(
        `Processed ${i + 1}/${commanders.length} -- ok=${counts.ok} not_found=${counts.not_found} error=${counts.error}`,
      );
    }
    await sleep(DELAY_MS);
  }

  console.log("Bulk commander synergy backfill complete.", counts);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
