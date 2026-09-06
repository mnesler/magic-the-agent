// LLM enrichment pass -- the piece of the corpus rebuild that actually
// fixes short-query retrieval (see db/migrations/0007_card_enrichment.sql
// and .claude/plans/reflective-plotting-brooks.md). For each card, calls
// an OpenRouter chat model with everything we know about it (oracle text,
// rulings, Scryfall's own crowdsourced mechanical tags, combo membership,
// top commander pairings) and asks for: free-form archetype/functional
// tags Scryfall's tagger doesn't cover (stax, voltron, aristocrats, ...),
// and a short plain-English functional summary -- the sentence that gives
// the embedding model real Commander-context vocabulary to match a query
// like "ramp" against, instead of raw oracle text alone.
//
// Two modes:
//   --pilot            Runs a small curated set of diverse cards through
//                       2-3 candidate models and prints outputs side by
//                       side, for a human to eyeball before committing to
//                       a full run. Writes nothing to the DB.
//   --model=<id>        Full resumable run over every card in mta_cards,
//                       skipping ones already enriched at PROMPT_VERSION.
//
// Usage:
//   npx tsx scripts/enrich-cards-llm.ts --pilot
//   npx tsx scripts/enrich-cards-llm.ts --model=anthropic/claude-haiku-4.5

import { pool } from "@/lib/db/pool";
import { withRetry } from "@/lib/http/with-retry";
import { getCombosForCard } from "@/lib/cards/combo-repo";
import { getTopCommandersForCard } from "@/lib/cards/synergy-repo";

const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const PROMPT_VERSION = "v1";
const CONCURRENCY = 8;

// Spans the price/quality spectrum on OpenRouter as of this write (see
// live pricing check: haiku-4.5 ~$1/$5 per M tokens, sonnet-5 ~$2/$10,
// gemini-3.1-flash-lite ~$0.25/$1.5) -- pilot compares them, human picks.
const PILOT_MODELS = [
  "google/gemini-3.1-flash-lite",
  "anthropic/claude-haiku-4.5",
  "anthropic/claude-sonnet-5",
];

// Curated for diversity, not size -- the point of the pilot is a human
// reading every output, so ~20 cards spanning archetypes beats 150 cards
// nobody actually reviews. Reuses names already validated against
// mta_cards during this session's measurement work.
const PILOT_CARD_NAMES = [
  "Sol Ring", // iconic fast mana
  "Swords to Plowshares", // iconic removal
  "Rhystic Study", // card draw engine
  "Demonic Tutor", // tutor
  "Wrath of God", // board wipe
  "Winter Orb", // stax
  "Kiki-Jiki, Mirror Breaker", // combo piece
  "Blood Artist", // aristocrats payoff
  "Sword of Fire and Ice", // voltron/equipment
  "Howling Mine", // group hug
  "Command Tower", // utility land
  "Forest", // basic land, trivial case
  "Grizzly Bears", // vanilla creature, should NOT be over-tagged
  "Goblin King", // tribal payoff (matches this session's Krenko work)
  "Skirk Prospector", // sac-for-mana, ambiguous ramp/aristocrats
  "Teferi, Master of Time", // planeswalker
  "Krenko, Mob Boss", // this session's reference commander
  "Cyclonic Rift", // removal/tempo, color-pip-heavy at overload
  "Mystic Remora", // draw, cost scales with spells cast
  "Gaea's Cradle", // land that's secretly a top-tier ramp piece
];

interface EnrichmentContext {
  oracle_id: string;
  name: string;
  type_line: string;
  oracle_text: string;
  power: string | null;
  toughness: string | null;
  loyalty: string | null;
  keywords: string[];
}

interface EnrichmentResult {
  tags: string[];
  summary: string;
}

function parseArgs() {
  const pilot = process.argv.includes("--pilot");
  const modelArg = process.argv.find((a) => a.startsWith("--model="));
  const modelsArg = process.argv.find((a) => a.startsWith("--models="));
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  return {
    pilot,
    model: modelArg?.split("=")[1],
    pilotModels: modelsArg?.split("=")[1]?.split(","),
    limit: limitArg ? Number(limitArg.split("=")[1]) : undefined,
  };
}

async function buildPromptContext(card: EnrichmentContext): Promise<string> {
  const [tagRows, rulingRows, combos, commanderPairings] = await Promise.all([
    pool.query(
      `SELECT tag_label, weight FROM mta_card_tags WHERE oracle_id = $1 ORDER BY weight DESC LIMIT 15`,
      [card.oracle_id],
    ),
    pool.query(
      `SELECT comment FROM mta_card_rulings WHERE oracle_id = $1 ORDER BY published_at DESC LIMIT 8`,
      [card.oracle_id],
    ),
    getCombosForCard(card.oracle_id, 3),
    getTopCommandersForCard(card.oracle_id, 5),
  ]);

  const lines = [
    `Name: ${card.name}`,
    `Type: ${card.type_line}`,
    `Oracle text: ${card.oracle_text || "(none)"}`,
  ];
  if (card.power || card.toughness) lines.push(`P/T: ${card.power ?? "?"}/${card.toughness ?? "?"}`);
  if (card.loyalty) lines.push(`Loyalty: ${card.loyalty}`);
  if (card.keywords.length) lines.push(`Keywords: ${card.keywords.join(", ")}`);
  if (tagRows.rows.length) {
    lines.push(`Scryfall community tags (mechanical, already known -- don't just repeat these): ${tagRows.rows.map((r) => r.tag_label).join(", ")}`);
  }
  if (rulingRows.rows.length) {
    lines.push(`Rulings:\n${rulingRows.rows.map((r) => `- ${r.comment}`).join("\n")}`);
  }
  if (combos.length) {
    lines.push(
      `Known combos this card is part of:\n${combos
        .map((c) => `- With ${c.cardNames.join(" + ")}: ${c.produces.join(", ") || c.description}`)
        .join("\n")}`,
    );
  }
  if (commanderPairings.length) {
    lines.push(
      `Commanders that play this card most (EDHREC): ${commanderPairings
        .map((p) => `${p.commanderName} (${Math.round(p.inclusionRate * 100)}% of decks)`)
        .join(", ")}`,
    );
  }
  return lines.join("\n");
}

const SYSTEM_PROMPT = `You are an expert Magic: The Gathering Commander (EDH) card analyst. Given structured data about one card, output ONLY a JSON object of this exact shape:
{"tags": string[], "summary": string}

"tags": 3-8 short, lowercase, hyphenated functional or archetype labels describing what this card DOES in a Commander deck (examples: "ramp", "sacrifice-outlet", "stax", "voltron", "aristocrats", "board-wipe", "combo-piece", "card-draw-engine", "graveyard-recursion", "group-hug"). Focus on archetype/strategic roles, not mechanical categories already listed as "Scryfall community tags" in the input -- don't just repeat those verbatim, add what they're missing. A vanilla creature with no synergy should get very few or zero tags -- do not invent function that isn't there.

"summary": exactly 1-2 plain-English sentences describing the card's Commander-relevant function, written the way an experienced deckbuilder would describe it to another player (e.g. "A one-mana artifact that taps for two colorless mana -- among the fastest ramp available in the format."). Be precise and grounded only in the data given; never invent rules text, rulings, or effects not present in the input.

Output ONLY the JSON object. No markdown fences, no commentary.`;

async function callModel(model: string, context: string): Promise<EnrichmentResult> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("OPENROUTER_API_KEY is required");

  return withRetry(async () => {
    const res = await fetch(CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: context },
        ],
        response_format: { type: "json_object" },
        temperature: 0.2,
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const err: any = new Error(`OpenRouter chat request failed: ${res.status} ${text}`);
      err.statusCode = res.status;
      throw err;
    }
    const json = await res.json();
    const content: string = json.choices?.[0]?.message?.content ?? "";
    const parsed = parseModelJson(content);
    if (!parsed) throw new Error(`Unparseable model output: ${content.slice(0, 200)}`);
    return parsed;
  }, { attempts: 4 });
}

function parseModelJson(content: string): EnrichmentResult | null {
  const tryParse = (text: string): EnrichmentResult | null => {
    try {
      const obj = JSON.parse(text);
      if (Array.isArray(obj.tags) && typeof obj.summary === "string") {
        return { tags: obj.tags.map(String), summary: obj.summary };
      }
    } catch {
      // fall through
    }
    return null;
  };
  const direct = tryParse(content);
  if (direct) return direct;
  const match = content.match(/\{[\s\S]*\}/);
  return match ? tryParse(match[0]) : null;
}

async function getCardContext(name: string): Promise<EnrichmentContext | null> {
  const { rows } = await pool.query(
    `SELECT oracle_id, name, type_line, oracle_text, power, toughness, loyalty, keywords
     FROM mta_cards WHERE name = $1`,
    [name],
  );
  return rows[0] ?? null;
}

async function runPilot(models: string[]) {
  console.log(`Pilot: ${PILOT_CARD_NAMES.length} cards x ${models.length} models\n`);
  for (const name of PILOT_CARD_NAMES) {
    const card = await getCardContext(name);
    if (!card) {
      console.log(`SKIP "${name}" -- not found in mta_cards`);
      continue;
    }
    const context = await buildPromptContext(card);
    console.log(`\n${"=".repeat(70)}\n${card.name}\n${"=".repeat(70)}`);
    for (const model of models) {
      try {
        const start = Date.now();
        const result = await callModel(model, context);
        const ms = Date.now() - start;
        console.log(`\n[${model}] (${ms}ms)`);
        console.log(`  tags: ${result.tags.join(", ")}`);
        console.log(`  summary: ${result.summary}`);
      } catch (err) {
        console.log(`\n[${model}] ERROR: ${err instanceof Error ? err.message : err}`);
      }
    }
  }
  console.log(`\n\nPilot complete. Pick a model and run:\n  npx tsx scripts/enrich-cards-llm.ts --model=<id>`);
  await pool.end();
}

async function processCard(model: string, oracleId: string, name: string, context: string): Promise<boolean> {
  try {
    const result = await callModel(model, context);
    await pool.query(
      `INSERT INTO mta_card_enrichment (oracle_id, functional_tags, functional_summary, model, prompt_version, generated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (oracle_id) DO UPDATE SET
         functional_tags = EXCLUDED.functional_tags,
         functional_summary = EXCLUDED.functional_summary,
         model = EXCLUDED.model,
         prompt_version = EXCLUDED.prompt_version,
         generated_at = now()`,
      [oracleId, result.tags, result.summary, model, PROMPT_VERSION],
    );
    return true;
  } catch (err) {
    console.warn(`  FAILED "${name}": ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

async function runFull(model: string, limit?: number) {
  console.log(`Full enrichment run with model=${model}, prompt_version=${PROMPT_VERSION}`);
  const { rows } = await pool.query(
    `SELECT oracle_id, name, type_line, oracle_text, power, toughness, loyalty, keywords
     FROM mta_cards c
     WHERE NOT EXISTS (
       SELECT 1 FROM mta_card_enrichment e
       WHERE e.oracle_id = c.oracle_id AND e.prompt_version = $1
     )
     ORDER BY name
     ${limit ? `LIMIT ${Number(limit)}` : ""}`,
    [PROMPT_VERSION],
  );
  console.log(`${rows.length} cards to enrich (already-done ones at this prompt_version skipped).`);

  let done = 0;
  let failed = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < rows.length) {
      const row = rows[cursor++];
      const context = await buildPromptContext(row as EnrichmentContext);
      const ok = await processCard(model, row.oracle_id, row.name, context);
      if (ok) done++;
      else failed++;
      if ((done + failed) % 200 === 0) {
        console.log(`Processed ${done + failed}/${rows.length} (ok=${done} failed=${failed})`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  console.log(`Enrichment complete. ok=${done} failed=${failed}`);
  await pool.end();
}

async function main() {
  const { pilot, model, pilotModels, limit } = parseArgs();
  if (pilot) {
    await runPilot(pilotModels ?? PILOT_MODELS);
    return;
  }
  if (!model) {
    console.error("Usage: npx tsx scripts/enrich-cards-llm.ts --pilot | --model=<openrouter-model-id> [--limit=N]");
    process.exit(1);
  }
  await runFull(model, limit);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
