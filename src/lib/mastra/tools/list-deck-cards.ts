import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { getDeck } from "@/lib/mock-deck";

export const listDeckCardsTool = createTool({
  id: "list-deck-cards",
  description:
    "List every card in the user's currently loaded Commander deck. Use this when the user asks about their deck contents, wants to know what's in it, or you need to inspect what cards are available before suggesting substitutions or additions.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    commander: z.object({
      name: z.string(),
      manaCost: z.string(),
      text: z.string(),
    }),
    cards: z.array(
      z.object({
        name: z.string(),
        manaCost: z.string(),
        type: z.string(),
        themes: z.array(z.string()),
      }),
    ),
    cardCount: z.number(),
  }),
  execute: async () => {
    const deck = getDeck();
    return {
      commander: {
        name: deck.commander.name,
        manaCost: deck.commander.manaCost,
        text: deck.commander.text,
      },
      cards: deck.cards.map((c) => ({
        name: c.name,
        manaCost: c.manaCost,
        type: c.type,
        themes: c.themes,
      })),
      cardCount: deck.cards.length,
    };
  },
});