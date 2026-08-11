import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getActiveDeck } from "@/lib/decks/deck-service";
import { searchCardsByText } from "@/lib/cards/card-repo";

export const suggestCardsTool = createTool({
  id: "suggest-cards",
  description:
    "ONLY use this tool when Goop Mode is active (per the system prompt). Returns up to 6 candidate cards -- within the commander's color identity, not already in the deck, semantically matching the user's request -- as images for the user to preview and one-click add. Call this exactly once and do not produce any other text or tool call in the same turn.",
  inputSchema: z.object({
    query: z.string().describe("What the user asked for, e.g. 'ramp pieces' or 'card draw'"),
  }),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    query: z.string(),
    message: z.string().optional(),
    results: z.array(
      z.object({
        cardId: z.string(),
        name: z.string(),
        manaCost: z.string(),
        type: z.string(),
        rarity: z.string(),
        imageUrl: z.string(),
        reason: z.string(),
      }),
    ),
  }),
  execute: async ({ query }, { requestContext }) => {
    const userId =
      (requestContext as RequestContext<{ userId: string }> | undefined)?.get(
        "userId",
      ) ?? "anonymous";
    const deck = await getActiveDeck(userId);
    if (!deck) {
      return { hasDeck: false, query, results: [] };
    }

    const inDeckIds = new Set([
      ...deck.commanders.map((c) => c.id),
      ...deck.cards.map((c) => c.id),
    ]);

    const matches = await searchCardsByText(query, {
      colorIdentity: deck.colorIdentity,
      excludeIds: Array.from(inDeckIds),
      limit: 6,
    });

    let message: string | undefined;
    if (matches.length === 0) {
      message = `Nothing matched "${query}" within your commander's colors -- try different wording (e.g. a card type, color, or theme like "ramp" or "card draw").`;
    }

    return {
      hasDeck: true,
      query,
      message,
      results: matches.map((card) => ({
        cardId: card.id,
        name: card.name,
        manaCost: card.manaCost,
        type: card.type,
        rarity: card.rarity,
        imageUrl: card.imageUrl,
        reason: `Similarity match for "${query}" within your colors.`,
      })),
    };
  },
});
