import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { lookupCard } from "@/lib/mock-deck";

export const lookupCardTool = createTool({
  id: "lookup-card",
  description:
    "Look up a Magic: The Gathering card by name (or partial name). Returns the card's name, mana cost, type, oracle text, and themes. Use this when the user asks about a specific card or wants to know what a card does.",
  inputSchema: z.object({
    query: z.string().describe("Card name or partial name to search for"),
  }),
  outputSchema: z.object({
    results: z.array(
      z.object({
        name: z.string(),
        manaCost: z.string(),
        type: z.string(),
        rarity: z.string(),
        text: z.string(),
        themes: z.array(z.string()),
      }),
    ),
    query: z.string(),
    count: z.number(),
  }),
  execute: async ({ query }) => {
    const matches = lookupCard(query);
    return {
      query,
      count: matches.length,
      results: matches.map((c) => ({
        name: c.name,
        manaCost: c.manaCost,
        type: c.type,
        rarity: c.rarity,
        text: c.text,
        themes: c.themes,
      })),
    };
  },
});