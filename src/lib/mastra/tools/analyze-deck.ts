import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { findCombosForDeck } from "@/lib/cards/combo-repo";
import { getCardsByIds } from "@/lib/cards/card-repo";
import type { MTGCard } from "@/lib/cards/types";

// Real Scryfall data has no hand-curated theme tags (Phase 1's mock pool
// did) -- approximate the same archetype signal via oracle-text/type-line
// regexes instead of a themes lookup.
const ARCHETYPE_PATTERNS: { key: string; label: string; pattern: RegExp }[] = [
  { key: "ramp", label: "Big-mana / ramp shell", pattern: /\badd\b[^.]*\bmana\b|search your library for a[^.]*\bland\b/i },
  { key: "tax", label: "Stax / tax prison", pattern: /you may pay \{/i },
  { key: "card-advantage", label: "Card-advantage engine", pattern: /draw a card/i },
  { key: "tutor", label: "Tutor-heavy combo line", pattern: /search your library for (a|an) (card|instant|sorcery|creature|artifact|enchantment)/i },
  { key: "proliferate", label: "Proliferate / counters", pattern: /proliferate/i },
  { key: "sacrifice", label: "Sacrifice / aristocrats", pattern: /sacrifice (a|another)/i },
];

// NOTE ON WHAT WE DON'T USE: the legacy combos table has a `bracket_tag`
// column (E/R/S/P/C/O) that looked like it might be a power-bracket rating
// at a glance. Checked it directly: one tag (E) covers 87% of rows with
// the *lowest* average popularity of any tag, which reads as a catch-all
// category, not an ordered power scale, and there's no documentation for
// what these letters mean. Rather than present a guess as fact, the power
// verdict below is grounded only in things we can vouch for: real assembled
// combos (via find-combos' own logic) and their real Spellbook popularity
// counts, plus the existing text-pattern archetype signal.
function verdictFor(archetypeCount: number, assembledCount: number): string {
  if (assembledCount >= 2) {
    return `High power — ${assembledCount} real combos assembled in this deck, plus ${archetypeCount} supporting engine(s). Likely cEDH-adjacent.`;
  }
  if (assembledCount === 1) {
    return `Mid-to-high power — one real combo is fully assembled, plus ${archetypeCount} supporting engine(s).`;
  }
  if (archetypeCount >= 3) {
    return "High power — multiple overlapping engines, though no fully-assembled combo was found. Cuttable at casual tables, strong at cEDH-adjacent tables.";
  }
  if (archetypeCount === 2) {
    return "Mid-power — focused strategy with redundancy.";
  }
  return "Casual — single-archetype, light interaction.";
}

export const analyzeDeckTool = createTool({
  id: "analyze-deck",
  description:
    "Analyze the user's Commander deck and produce a structured assessment: theme tags, mana curve, color balance, win-con archetypes, real assembled/near-complete combos, and a power-level verdict grounded in that combo data. Use this when the user asks for a deck overview, power assessment, or strategic breakdown.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    commanders: z.array(z.string()),
    themes: z.array(z.string()),
    averageCmc: z.number(),
    curve: z.record(z.string(), z.number()),
    colorCount: z.record(z.string(), z.number()),
    archetypes: z.array(z.string()),
    assembledCombos: z.array(z.string()),
    nearCompleteCombos: z.array(z.string()),
    verdict: z.string(),
    // {name, imageUrl}[] for near-complete combos' missing card -- chat.tsx's
    // hover-preview map reads this generic field for cards this tool names
    // that aren't already in the deck.
    cardImages: z.array(z.object({ name: z.string(), imageUrl: z.string() })),
  }),
  execute: async (_input, { requestContext }) => {
    const deck = await getRequestDeck(requestContext as RequestContext<ChatRequestContext> | undefined);
    if (!deck) {
      return {
        hasDeck: false,
        commanders: [],
        themes: [],
        averageCmc: 0,
        curve: {},
        colorCount: {},
        archetypes: [],
        assembledCombos: [],
        nearCompleteCombos: [],
        verdict: "No deck loaded yet.",
        cardImages: [],
      };
    }

    // Expand qty so the curve, average CMC, and color counts weight
    // 13 Forests as 13 cards, not 1.
    const allCards: MTGCard[] = [
      ...deck.commanders,
      ...deck.cards.flatMap((e) => Array(e.qty).fill(e.card) as MTGCard[]),
    ];

    const curve: Record<string, number> = {};
    let cmcSum = 0;
    for (const c of allCards) {
      const bucket = c.cmc >= 7 ? "7+" : String(c.cmc);
      curve[bucket] = (curve[bucket] ?? 0) + 1;
      cmcSum += c.cmc;
    }

    const colorCount: Record<string, number> = {};
    for (const c of allCards) {
      for (const color of c.colors) {
        colorCount[color] = (colorCount[color] ?? 0) + 1;
      }
    }

    const themes: string[] = [];
    const archetypes: string[] = [];
    for (const { key, label, pattern } of ARCHETYPE_PATTERNS) {
      if (allCards.some((c) => pattern.test(c.text) || pattern.test(c.type))) {
        themes.push(key);
        archetypes.push(label);
      }
    }
    if (archetypes.length === 0) archetypes.push("Midrange");

    const ownedIds = Array.from(new Set(allCards.map((c) => c.id)));
    const { assembled, nearComplete } = await findCombosForDeck(ownedIds, deck.colorIdentity, {
      assembledLimit: 10,
      nearCompleteLimit: 5,
    });
    const assembledCombos = assembled.map(
      (c) => `${c.cardNames.join(" + ")} → ${c.produces.join(", ")}`,
    );
    const nearCompleteCombos = nearComplete.map(
      (c) => `${c.cardNames.join(" + ")} (missing ${c.missingCardName}) → ${c.produces.join(", ")}`,
    );

    const missingIds = Array.from(
      new Set(nearComplete.map((c) => c.missingCardId).filter((id): id is string => !!id)),
    );
    const missingCardMap = await getCardsByIds(missingIds);
    const cardImages = Array.from(missingCardMap.values()).map((c) => ({
      name: c.name,
      imageUrl: c.imageUrl,
    }));

    return {
      hasDeck: true,
      commanders: deck.commanders.map((c) => c.name),
      themes,
      averageCmc: Math.round((cmcSum / allCards.length) * 10) / 10,
      curve,
      colorCount,
      archetypes,
      assembledCombos,
      nearCompleteCombos,
      verdict: verdictFor(archetypes.length, assembled.length),
      cardImages,
    };
  },
});
