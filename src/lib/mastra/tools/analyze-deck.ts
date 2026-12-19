import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { findCombosForDeck } from "@/lib/cards/combo-repo";
import { getCardsByIds } from "@/lib/cards/card-repo";
import { computeDeckAnalysis, verdictFor } from "@/lib/decks/deck-analysis";
import type { MTGCard } from "@/lib/cards/types";

export const analyzeDeckTool = createTool({
  id: "analyze-deck",
  description:
    "Analyze the user's Commander deck and produce a structured assessment: theme tags, nonland mana curve, average nonland CMC, color balance, win-con archetypes, real assembled/near-complete combos, and a power-level verdict grounded in that combo data. Use this when the user asks for a deck overview, power assessment, or strategic breakdown.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    commanders: z.array(z.string()),
    themes: z.array(z.string()),
    averageCmc: z.number(),
    curve: z.record(z.string(), z.number()),
    colorCount: z.record(z.string(), z.number()),
    archetypes: z.array(z.string()),
    assembledCombos: z.array(z.string()),
    nearCompleteCombos: z.array(z.string()),
    verdict: z.string(),
    // {name, imageUrl}[] for near-complete combos' missing card -- chat.tsx's
    // hover-preview map reads this generic field for cards this tool names
    // that aren't already in the deck.
    cardImages: z.array(z.object({ name: z.string(), imageUrl: z.string() })),
  }),
  execute: async (_input, { requestContext }) => {
    const deck = await getRequestDeck(requestContext as RequestContext<ChatRequestContext> | undefined);
    if (!deck) {
      return {
        hasDeck: false,
        commanders: [],
        themes: [],
        averageCmc: 0,
        curve: {},
        colorCount: {},
        archetypes: [],
        assembledCombos: [],
        nearCompleteCombos: [],
        verdict: "No deck loaded yet.",
        cardImages: [],
      };
    }

    // Expand qty so curve, average nonland CMC, and color counts weight
    // multi-copy cards accurately.
    const allCards: MTGCard[] = [
      ...deck.commanders,
      ...deck.cards.flatMap((e) => Array(e.qty).fill(e.card) as MTGCard[]),
    ];

    const { themes, archetypes, averageCmc, curve, colorCount } = computeDeckAnalysis(allCards);

    const ownedIds = Array.from(new Set(allCards.map((c) => c.id)));
    const { assembled, nearComplete } = await findCombosForDeck(ownedIds, deck.colorIdentity, {
      assembledLimit: 10,
      nearCompleteLimit: 5,
    });
    const assembledCombos = assembled.map(
      (c) => `${c.cardNames.join(" + ")} → ${c.produces.join(", ")}`,
    );
    const nearCompleteCombos = nearComplete.map(
      (c) => `${c.cardNames.join(" + ")} (missing ${c.missingCardName}) → ${c.produces.join(", ")}`,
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
      commanders: deck.commanders.map((c) => c.name),
      themes,
      averageCmc,
      curve,
      colorCount,
      archetypes,
      assembledCombos,
      nearCompleteCombos,
      verdict: verdictFor(archetypes.length, assembled.length),
      cardImages,
    };
  },
});
