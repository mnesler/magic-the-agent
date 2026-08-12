import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getActiveDeck } from "@/lib/decks/deck-service";
import { findCombosForDeck } from "@/lib/cards/combo-repo";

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
  }),
  execute: async (_input, { requestContext }) => {
    const userId =
      (requestContext as RequestContext<{ userId: string }> | undefined)?.get(
        "userId",
      ) ?? "anonymous";
    const deck = await getActiveDeck(userId);
    if (!deck) {
      return { hasDeck: false, assembled: [], nearComplete: [] };
    }

    const ownedCardIds = [...deck.commanders, ...deck.cards].map((c) => c.id);
    const { assembled, nearComplete } = await findCombosForDeck(
      ownedCardIds,
      deck.colorIdentity,
    );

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
    };
  },
});
