import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";

export const listDeckCardsTool = createTool({
  id: "list-deck-cards",
  description:
    "List every card in the user's currently loaded Commander deck (including its commander(s)), with prices. Use this when the user asks about their deck contents, wants to know what's in it, asks what the deck is worth, or you need to inspect what cards are available before suggesting substitutions or additions.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    commanders: z.array(
      z.object({
        id: z.string(),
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
        qty: z.number(),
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
    const deck = await getRequestDeck(requestContext as RequestContext<ChatRequestContext> | undefined);
    if (!deck) {
      return { hasDeck: false, commanders: [], cards: [], cardCount: 0, totalPriceUsd: null };
    }

    // Price total is qty-weighted; cards with unknown prices contribute 0.
    const priced = [
      ...deck.commanders.map((c) => ({ price: c.priceUsd, qty: 1 })),
      ...deck.cards.map((e) => ({ price: e.card.priceUsd, qty: e.qty })),
    ].filter((p): p is { price: number; qty: number } => p.price != null);
    const totalPriceUsd =
      priced.length > 0
        ? Math.round(priced.reduce((a, p) => a + p.price * p.qty, 0) * 100) / 100
        : null;

    return {
      hasDeck: true,
      commanders: deck.commanders.map((c) => ({
        id: c.id,
        name: c.name,
        manaCost: c.manaCost,
        text: c.text,
        imageUrl: c.imageUrl,
        priceUsd: c.priceUsd,
      })),
      cards: deck.cards.map(({ card: c, qty }) => ({
        id: c.id,
        name: c.name,
        qty,
        manaCost: c.manaCost,
        type: c.type,
        imageUrl: c.imageUrl,
        priceUsd: c.priceUsd,
      })),
      cardCount: deck.cards.reduce((sum, e) => sum + e.qty, 0),
      totalPriceUsd,
    };
  },
});
