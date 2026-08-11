import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getActiveDeck } from "@/lib/decks/deck-service";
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

export const analyzeDeckTool = createTool({
  id: "analyze-deck",
  description:
    "Analyze the user's Commander deck and produce a structured assessment: theme tags, mana curve, color balance, win-con archetypes, and a brief power-level verdict. Use this when the user asks for a deck overview, power assessment, or strategic breakdown.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    commanders: z.array(z.string()),
    themes: z.array(z.string()),
    averageCmc: z.number(),
    curve: z.record(z.string(), z.number()),
    colorCount: z.record(z.string(), z.number()),
    archetypes: z.array(z.string()),
    verdict: z.string(),
  }),
  execute: async (_input, { requestContext }) => {
    const userId =
      (requestContext as RequestContext<{ userId: string }> | undefined)?.get(
        "userId",
      ) ?? "anonymous";
    const deck = await getActiveDeck(userId);
    if (!deck) {
      return {
        hasDeck: false,
        commanders: [],
        themes: [],
        averageCmc: 0,
        curve: {},
        colorCount: {},
        archetypes: [],
        verdict: "No deck loaded yet.",
      };
    }

    const allCards: MTGCard[] = [...deck.commanders, ...deck.cards];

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

    const verdict =
      archetypes.length >= 3
        ? "High power — multiple overlapping engines. Cuttable at casual tables, strong at cEDH-adjacent tables."
        : archetypes.length === 2
          ? "Mid-power — focused strategy with redundancy."
          : "Casual — single-archetype, light interaction.";

    return {
      hasDeck: true,
      commanders: deck.commanders.map((c) => c.name),
      themes,
      averageCmc: Math.round((cmcSum / allCards.length) * 10) / 10,
      curve,
      colorCount,
      archetypes,
      verdict,
    };
  },
});
