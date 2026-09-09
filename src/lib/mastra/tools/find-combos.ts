import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { findCombosForDeck } from "@/lib/cards/combo-repo";
import { getCardsByIds } from "@/lib/cards/card-repo";

export const findCombosTool = createTool({
  id: "find-combos",
  description:
    "Find infinite/game-winning combos relevant to the user's loaded deck, sourced from a real combo database (Commander Spellbook). Returns combos already fully assembled in the deck, and combos missing exactly one card (named) that fits the commander's color identity. Use when the user asks about combos, synergies, or what their deck can do.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    assembled: z.array(
      z.object({
        cardNames: z.array(z.string()),
        produces: z.array(z.string()),
        description: z.string(),
        manaNeeded: z.string(),
      }),
    ),
    nearComplete: z.array(
      z.object({
        cardNames: z.array(z.string()),
        produces: z.array(z.string()),
        description: z.string(),
        manaNeeded: z.string(),
        missingCardName: z.string(),
      }),
    ),
    // {name, imageUrl}[] for cards named in nearComplete's missingCardName
    // that aren't already in the deck -- chat.tsx's hover-preview map reads
    // this generic field for tools whose main payload has no per-card image.
    cardImages: z.array(z.object({ name: z.string(), imageUrl: z.string() })),
  }),
  execute: async (_input, { requestContext }) => {
    const deck = await getRequestDeck(requestContext as RequestContext<ChatRequestContext> | undefined);
    if (!deck) {
      return { hasDeck: false, assembled: [], nearComplete: [], cardImages: [] };
    }

    const ownedCardIds = [
      ...deck.commanders.map((c) => c.id),
      ...deck.cards.map((e) => e.card.id),
    ];
    const { assembled, nearComplete } = await findCombosForDeck(
      ownedCardIds,
      deck.colorIdentity,
    );

    const missingIds = Array.from(
      new Set(nearComplete.map((c) => c.missingCardId).filter((id): id is string => !!id)),
    );
    const missingCardMap = await getCardsByIds(missingIds);
    const cardImages = Array.from(missingCardMap.values()).map((c) => ({
      name: c.name,
      imageUrl: c.imageUrl,
    }));

    return {
      hasDeck: true,
      assembled: assembled.map((c) => ({
        cardNames: c.cardNames,
        produces: c.produces,
        description: c.description,
        manaNeeded: c.manaNeeded,
      })),
      nearComplete: nearComplete.map((c) => ({
        cardNames: c.cardNames,
        produces: c.produces,
        description: c.description,
        manaNeeded: c.manaNeeded,
        missingCardName: c.missingCardName!,
      })),
      cardImages,
    };
  },
});
