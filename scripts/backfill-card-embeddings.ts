// Re-embeds every card in mta_cards with the full corpus-rebuild text (see
// .claude/plans/reflective-plotting-brooks.md): type_line + oracle_text,
// plus Scryfall keywords, a handful of Scryfall's own crowdsourced tag
// labels (mta_card_tags), and the LLM-generated archetype tags + plain-
// English functional summary (mta_card_enrichment). The functional summary
// is the piece that actually fixes short-query recall -- it gives the
// embedding model real Commander-context vocabulary ("among the fastest
// ramp available in the format") instead of raw oracle text alone, which
// for a card like Sol Ring ("{T}: Add {C}{C}.") shares no words with a
// query like "ramp" at all.
//
// Still excludes the card's own name (kept from this session's earlier
// fix -- neutral-to-good, no reason to reintroduce it). Safe to re-run;
// upsert-by-oracle_id overwrites the prior vector.
//
// Usage: npx tsx scripts/backfill-card-embeddings.ts

import { pool } from "@/lib/db/pool";
import { ensureCardsIndex, vectorStore, CARDS_INDEX_NAME } from "@/lib/mastra/vector";
import { embedTexts } from "@/lib/embeddings/openrouter-embed";

const BATCH_SIZE = 500;
// Scryfall tags per card can run long after the ancestor-closure ingest
// (mta_card_tags materializes parent categories too) -- cap how many
// labels go into the embedded text so it stays dominated by the card's
// actual rules text and the LLM summary, not a sprawl of tag names.
const MAX_TAG_LABELS = 8;

// Scryfall's Tagger project also catalogs card-NAME trivia and print
// history alongside real gameplay function (verified by inspection: a
// vanilla Grizzly Bears' top tags were "meme", "real life animal name",
// "single english word name" -- zero gameplay signal). These are the full
// descendant sets of every such root found in the taxonomy (card-names,
// meme, type-errata, unique-type-line/-token/-mana-cost, fun-ruling,
// potentially-black-border, aesthetic-counter) -- excluded from the
// embedded text only; mta_card_tags itself still stores them untouched in
// case they're ever useful for direct lookup. "digital-only-mechanics" was
// deliberately NOT treated as a meta root: Scryfall nests genuinely
// important gameplay tags (seek-*, conjure-*) under it for print-history
// reasons, and excluding the root would have thrown those out too.
const META_TAG_SLUGS = new Set([
  "aesthetic-counter", "alliteration", "anagram", "card-names", "creature-type-hero",
  "creature-type-lycanthrope", "creature-type-monster", "creature-type-name", "creature-type-ship",
  "deprecated-legend-type", "dnd-spell", "doctor-who-episode-name", "doctor-who-episode-saga",
  "eponymous", "eponymous-planeswalker", "fallout-perk-name", "fallout-vault-saga", "fun-ruling",
  "functional-reminder-counter", "game-name", "inscryption-achievement", "magic-term-name",
  "marvel-storyline-name", "mathy-name", "meme", "misnomer", "mob-name", "namesake-spell",
  "nonfunctional-reminder-counter", "onomatopoeia", "portmanteau", "potentially-black-border",
  "preexisting-dnd-background", "punny-name", "quote-name", "real-life-animal-name",
  "rhyming-name", "roman-numeral", "school-name", "shares-name-with-a-format",
  "shares-name-with-a-mechanic", "shares-name-with-a-set", "single-english-word-name",
  "sports-name", "three-letter-name", "tongue-twister", "type-addition-book", "type-addition-frog",
  "type-addition-from-none", "type-addition-human", "type-addition-noble", "type-addition-phyrexian",
  "type-addition-rabbit", "type-addition-sorcerer", "type-errata", "type-errata-addition",
  "type-errata-cephalid", "type-errata-cheetah", "type-errata-chicken", "type-errata-cobra",
  "type-errata-dinosaur", "type-errata-egg", "type-errata-falcon", "type-errata-genericise",
  "type-errata-ghost", "type-errata-ghoul", "type-errata-hound", "type-errata-lion",
  "type-errata-lord", "type-errata-mammoth", "type-errata-naga", "type-errata-name-self",
  "type-errata-roc", "type-errata-shark", "type-errata-specific", "type-errata-specific-ape",
  "type-errata-specific-bird", "type-errata-specific-cat", "type-errata-specific-elemental",
  "type-errata-specific-fish", "type-errata-specific-horse", "type-errata-specific-insect",
  "type-errata-specific-ouphe", "type-errata-specific-snake", "type-errata-specific-spirit",
  "type-errata-specific-wizard", "type-errata-specific-yeti", "type-errata-specific-zombie",
  "type-errata-summon-creature", "type-errata-tiger", "type-errata-viashino", "type-errata-vulture",
  "type-removal-cat-rakshasa", "unique-creature-type", "unique-mana-cost", "unique-plane-type",
  "unique-planeswalker-type", "unique-token", "unique-type-line", "virtual-legendary",
]);

interface Row {
  oracle_id: string;
  name: string;
  type_line: string;
  oracle_text: string;
  keywords: string[];
  tag_labels: string[] | null;
  functional_tags: string[] | null;
  functional_summary: string | null;
}

function buildEmbedText(r: Row): string {
  const parts = [r.type_line, r.oracle_text];
  if (r.keywords.length) parts.push(`Keywords: ${r.keywords.join(", ")}`);
  if (r.tag_labels?.length) parts.push(`Tags: ${r.tag_labels.join(", ")}`);
  if (r.functional_tags?.length) parts.push(`Archetype: ${r.functional_tags.join(", ")}`);
  if (r.functional_summary) parts.push(r.functional_summary);
  return parts.filter(Boolean).join("\n");
}

async function embedAndUpsertBatch(rows: Row[]): Promise<void> {
  if (rows.length === 0) return;
  const texts = rows.map(buildEmbedText);
  const vectors = await embedTexts(texts);
  await vectorStore.upsert({
    indexName: CARDS_INDEX_NAME,
    ids: rows.map((r) => r.oracle_id),
    vectors,
    metadata: rows.map((r) => ({ name: r.name })),
  });
}

async function main() {
  console.log("Ensuring pgvector index exists...");
  await ensureCardsIndex();

  const { rows } = await pool.query<Row>(
    `SELECT c.oracle_id, c.name, c.type_line, c.oracle_text, c.keywords,
       COALESCE(e.functional_tags, '{}') AS functional_tags,
       COALESCE(e.functional_summary, '') AS functional_summary,
       COALESCE(tl.labels, '{}') AS tag_labels
     FROM mta_cards c
     LEFT JOIN mta_card_enrichment e ON e.oracle_id = c.oracle_id
     LEFT JOIN LATERAL (
       SELECT array_agg(tag_label) AS labels
       FROM (
         SELECT DISTINCT tag_label,
           CASE weight WHEN 'very_strong' THEN 3 WHEN 'strong' THEN 2 ELSE 1 END AS w
         FROM mta_card_tags mct
         WHERE mct.oracle_id = c.oracle_id AND NOT (mct.tag_slug = ANY($1::text[]))
         ORDER BY w DESC LIMIT ${MAX_TAG_LABELS}
       ) sub
     ) tl ON true
     ORDER BY c.oracle_id`,
    [Array.from(META_TAG_SLUGS)],
  );
  console.log(`Re-embedding ${rows.length} cards (type_line + oracle_text + keywords + tags + LLM summary)...`);

  let processed = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    await embedAndUpsertBatch(batch);
    processed += batch.length;
    console.log(`Processed ${processed}/${rows.length}`);
  }

  console.log("Backfill complete.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
