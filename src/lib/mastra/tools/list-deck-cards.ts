import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getActiveDeck } from "@/lib/decks/deck-service";

export const listDeckCardsTool = createTool({
  id: "list-deck-cards",
  description:
    "List every card in the user's currently loaded Commander deck (including its commander(s)), with prices. Use this when the user asks about their deck contents, wants to know what's in it, asks what the deck is worth, or you need to inspect what cards are available before suggesting substitutions or additions.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    commanders: z.array(
      z.object({
        name: z.string(),
        manaCost: z.string(),
        text: z.string(),
        imageUrl: z.string(),
        priceUsd: z.number().nullable(),
      }),
    ),
    cards: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        manaCost: z.string(),
        type: z.string(),
        imageUrl: z.string(),
        priceUsd: z.number().nullable(),
      }),
    ),
    cardCount: z.number(),
    totalPriceUsd: z.number().nullable(),
  }),
  execute: async (_input, { requestContext }) => {
    const userId =
      (requestContext as RequestContext<{ userId: string }> | undefined)?.get(
        "userId",
      ) ?? "anonymous";
    const deck = await getActiveDeck(userId);
    if (!deck) {
      return { hasDeck: false, commanders: [], cards: [], cardCount: 0, totalPriceUsd: null };
    }

    const allCards = [...deck.commanders, ...deck.cards];
    const knownPrices = allCards.map((c) => c.priceUsd).filter((p): p is number => p != null);
    const totalPriceUsd =
      knownPrices.length > 0 ? Math.round(knownPrices.reduce((a, b) => a + b, 0) * 100) / 100 : null;

    return {
      hasDeck: true,
      commanders: deck.commanders.map((c) => ({
        name: c.name,
        manaCost: c.manaCost,
        text: c.text,
        imageUrl: c.imageUrl,
        priceUsd: c.priceUsd,
      })),
      cards: deck.cards.map((c) => ({
        id: c.id,
        name: c.name,
        manaCost: c.manaCost,
        type: c.type,
        imageUrl: c.imageUrl,
        priceUsd: c.priceUsd,
      })),
      cardCount: deck.cards.length,
      totalPriceUsd,
    };
  },
});
