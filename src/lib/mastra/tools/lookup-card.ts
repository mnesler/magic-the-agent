import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { searchCardsByName } from "@/lib/cards/card-repo";

export const lookupCardTool = createTool({
  id: "lookup-card",
  description:
    "Look up a Magic: The Gathering card by name (or partial name). Returns the card's name, mana cost, type, and oracle text. Use this when the user asks about a specific card or wants to know what a card does.",
  inputSchema: z.object({
    query: z.string().describe("Card name or partial name to search for"),
  }),
  outputSchema: z.object({
    results: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        manaCost: z.string(),
        type: z.string(),
        rarity: z.string(),
        text: z.string(),
        imageUrl: z.string(),
        priceUsd: z.number().nullable(),
      }),
    ),
    query: z.string(),
    count: z.number(),
  }),
  execute: async ({ query }) => {
    const matches = await searchCardsByName(query, 5);
    return {
      query,
      count: matches.length,
      results: matches.map((c) => ({
        id: c.id,
        name: c.name,
        manaCost: c.manaCost,
        type: c.type,
        rarity: c.rarity,
        text: c.text,
        imageUrl: c.imageUrl,
        priceUsd: c.priceUsd,
      })),
    };
  },
});
