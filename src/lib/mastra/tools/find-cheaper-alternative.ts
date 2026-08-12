import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getActiveDeck } from "@/lib/decks/deck-service";
import { getCardByName, searchCardsByText } from "@/lib/cards/card-repo";

export const findCheaperAlternativeTool = createTool({
  id: "find-cheaper-alternative",
  description:
    "Given a specific card by name, find cheaper cards that do something similar, within the loaded deck's color identity. Use when the user asks for a budget swap, a cheaper version of a card, or says a card is too expensive.",
  inputSchema: z.object({
    cardName: z.string().describe("The card to find an alternative to"),
    maxPriceUsd: z
      .number()
      .optional()
      .describe("Ceiling in USD; defaults to the target card's own price if omitted"),
  }),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    found: z.boolean(),
    targetCard: z
      .object({ name: z.string(), priceUsd: z.number().nullable() })
      .optional(),
    message: z.string().optional(),
    alternatives: z.array(
      z.object({
        cardId: z.string(),
        name: z.string(),
        manaCost: z.string(),
        type: z.string(),
        imageUrl: z.string(),
        priceUsd: z.number().nullable(),
      }),
    ),
    ragTimingMs: z
      .object({
        embed: z.number(),
        vectorQuery: z.number(),
        hydrate: z.number(),
        total: z.number(),
      })
      .optional()
      .describe("Round-trip breakdown for the semantic search this call made: OpenRouter embedding call, pgvector query, Postgres hydration"),
  }),
  execute: async ({ cardName, maxPriceUsd }, { requestContext }) => {
    const userId =
      (requestContext as RequestContext<{ userId: string }> | undefined)?.get(
        "userId",
      ) ?? "anonymous";
    const deck = await getActiveDeck(userId);
    if (!deck) {
      return { hasDeck: false, found: false, alternatives: [] };
    }

    const target = await getCardByName(cardName);
    if (!target) {
      return {
        hasDeck: true,
        found: false,
        message: `Couldn't find a card named "${cardName}".`,
        alternatives: [],
      };
    }

    const ceiling = maxPriceUsd ?? (target.priceUsd ?? undefined);
    const inDeckIds = new Set([
      ...deck.commanders.map((c) => c.id),
      ...deck.cards.map((c) => c.id),
      target.id,
    ]);

    const { results: matches, timing } = await searchCardsByText(
      `${target.name} ${target.type} ${target.text}`,
      {
        colorIdentity: deck.colorIdentity,
        excludeIds: Array.from(inDeckIds),
        limit: 12,
        maxPriceUsd: ceiling,
      },
    );

    // Semantic similarity picks the candidate pool; within that pool, cheapest first.
    const alternatives = matches
      .slice()
      .sort((a, b) => (a.priceUsd ?? Infinity) - (b.priceUsd ?? Infinity))
      .slice(0, 5)
      .map((c) => ({
        cardId: c.id,
        name: c.name,
        manaCost: c.manaCost,
        type: c.type,
        imageUrl: c.imageUrl,
        priceUsd: c.priceUsd,
      }));

    return {
      hasDeck: true,
      found: true,
      targetCard: { name: target.name, priceUsd: target.priceUsd },
      message:
        alternatives.length === 0
          ? `No cheaper in-color alternative to ${target.name} found${ceiling != null ? ` under $${ceiling}` : ""}.`
          : undefined,
      alternatives,
      ragTimingMs: {
        embed: timing.embedMs,
        vectorQuery: timing.vectorQueryMs,
        hydrate: timing.hydrateMs,
        total: timing.totalMs,
      },
    };
  },
});
