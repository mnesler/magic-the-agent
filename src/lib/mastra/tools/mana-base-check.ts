import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import type { ManaColor, MTGCard } from "@/lib/cards/types";

const PIP_COLORS: ManaColor[] = ["W", "U", "B", "R", "G"];

// Every {X} mana-cost symbol containing this color counts as one pip -- a
// hybrid symbol like {U/B} counts toward both U and B, which slightly
// overstates hybrid demand but matches how most deckbuilding guides count it.
function countPips(cards: MTGCard[]): Record<string, number> {
  const pips: Record<string, number> = {};
  for (const card of cards) {
    const symbols = card.manaCost.match(/\{([^}]+)\}/g) ?? [];
    for (const symbol of symbols) {
      const inner = symbol.slice(1, -1);
      for (const color of PIP_COLORS) {
        if (inner.includes(color)) pips[color] = (pips[color] ?? 0) + 1;
      }
    }
  }
  return pips;
}

// A "source" is any card (land, rock, dork, ritual, etc.) that can produce
// the color -- real Scryfall produced_mana data, not a land-count guess.
function countSources(cards: MTGCard[]): Record<string, number> {
  const sources: Record<string, number> = {};
  for (const card of cards) {
    for (const color of card.producedMana) {
      sources[color] = (sources[color] ?? 0) + 1;
    }
  }
  return sources;
}

// Commonly-cited EDH rule of thumb (Frank Karsten-style source-count
// guidance): roughly 8 sources for a color you need turn-3-ish access to.
// Presented as a heuristic in the tool's output text, not asserted as a hard rule.
const MIN_RECOMMENDED_SOURCES = 8;

export const manaBaseCheckTool = createTool({
  id: "mana-base-check",
  description:
    "Check the loaded deck's mana base: for each color in the commander's identity, how many mana pips the deck actually demands vs. how many real sources (lands, rocks, dorks -- anything with produced_mana) it has for that color, plus total land count. Use when the user asks if their manabase is good, if they're missing colored sources, or about mana consistency.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    landCount: z.number(),
    manaSourceCount: z.number(),
    colors: z.array(
      z.object({
        color: z.string(),
        pips: z.number(),
        sources: z.number(),
      }),
    ),
    warnings: z.array(z.string()),
  }),
  execute: async (_input, { requestContext }) => {
    const deck = await getRequestDeck(requestContext as RequestContext<ChatRequestContext> | undefined);
    if (!deck) {
      return { hasDeck: false, landCount: 0, manaSourceCount: 0, colors: [], warnings: [] };
    }

    // Expand qty so 13 Forests count as 13 lands / 13 green sources.
    const allCards = [
      ...deck.commanders,
      ...deck.cards.flatMap((e) => Array(e.qty).fill(e.card) as MTGCard[]),
    ];
    const landCount = allCards.filter((c) => c.type.includes("Land")).length;
    const manaSourceCount = allCards.filter((c) => c.producedMana.length > 0).length;

    const pips = countPips(allCards);
    const sources = countSources(allCards);

    const relevantColors = deck.colorIdentity.filter((c): c is ManaColor =>
      PIP_COLORS.includes(c),
    );
    const colors = relevantColors.map((color) => ({
      color,
      pips: pips[color] ?? 0,
      sources: sources[color] ?? 0,
    }));

    const warnings: string[] = [];
    for (const c of colors) {
      if (c.pips > 0 && c.sources < MIN_RECOMMENDED_SOURCES) {
        warnings.push(
          `${c.color}: only ${c.sources} source(s) for ${c.pips} pip(s) across the deck -- commonly-cited guidance suggests at least ${MIN_RECOMMENDED_SOURCES} sources for reliable access.`,
        );
      }
    }
    if (landCount > 0 && landCount < 33) {
      warnings.push(`Only ${landCount} lands -- most 100-card Commander decks run 35-38.`);
    }

    return { hasDeck: true, landCount, manaSourceCount, colors, warnings };
  },
});
