import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { getDeck } from "@/lib/mock-deck";

export const analyzeDeckTool = createTool({
  id: "analyze-deck",
  description:
    "Analyze the user's Commander deck and produce a structured assessment: theme tags, mana curve, color balance, win-con archetypes, and a brief power-level verdict. Use this when the user asks for a deck overview, power assessment, or strategic breakdown.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    commander: z.string(),
    themes: z.array(z.string()),
    averageCmc: z.number(),
    curve: z.record(z.string(), z.number()),
    colorCount: z.record(z.string(), z.number()),
    archetypes: z.array(z.string()),
    verdict: z.string(),
  }),
  execute: async () => {
    const deck = getDeck();
    const allCards = [deck.commander, ...deck.cards];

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

    const themeSet = new Set<string>();
    for (const c of allCards) {
      for (const t of c.themes) themeSet.add(t);
    }

    const archetypes: string[] = [];
    if (themeSet.has("ramp")) archetypes.push("Big-mana / ramp shell");
    if (themeSet.has("tax")) archetypes.push("Stax / tax prison");
    if (themeSet.has("card-advantage")) archetypes.push("Card-advantage engine");
    if (themeSet.has("tutor")) archetypes.push("Tutor-heavy combo line");
    if (themeSet.has("proliferate")) archetypes.push("Proliferate / counters");
    if (archetypes.length === 0) archetypes.push("Midrange");

    const verdict =
      archetypes.length >= 3
        ? "High power — multiple overlapping engines. Cuttable at casual tables, strong at cEDH-adjacent tables."
        : archetypes.length === 2
          ? "Mid-power — focused strategy with redundancy."
          : "Casual — single-archetype, light interaction.";

    return {
      commander: deck.commander.name,
      themes: Array.from(themeSet),
      averageCmc: Math.round((cmcSum / allCards.length) * 10) / 10,
      curve,
      colorCount,
      archetypes,
      verdict,
    };
  },
});