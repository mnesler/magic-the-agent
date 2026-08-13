import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { searchCardsByText } from "@/lib/cards/card-repo";
import { findCombosForDeck } from "@/lib/cards/combo-repo";

export const suggestCardsTool = createTool({
  id: "suggest-cards",
  description:
    "ONLY use this tool when Goop Mode is active (per the system prompt). Returns up to 6 candidate cards -- within the commander's color identity, not already in the deck, semantically matching the user's request -- as images for the user to preview and one-click add. Any candidate that would complete a real combo with a card already in the deck is flagged in its reason. Call this exactly once and do not produce any other text or tool call in the same turn.",
  inputSchema: z.object({
    query: z.string().describe("What the user asked for, e.g. 'ramp pieces' or 'card draw'"),
    maxPriceUsd: z
      .number()
      .optional()
      .describe("If the user gave a budget, the highest USD price a suggested card may have"),
  }),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    goopModeActive: z.boolean(),
    // Deck the suggestions were generated against -- quick-add must POST to
    // this deck even if the user switches decks before clicking +.
    deckId: z.string().optional(),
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
        priceUsd: z.number().nullable(),
        reason: z.string(),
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
  execute: async ({ query, maxPriceUsd }, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;

    // The tool description asks the model to only call this in Goop Mode,
    // but that's advisory -- nothing stops it from calling this anyway
    // (e.g. a weaker model reusing a pattern from earlier in the
    // conversation). Enforce it here: outside Goop Mode, return no results
    // rather than trusting the prompt. The client also gates its image-grid
    // rendering on `goopModeActive`, so a stray call like this can't lock a
    // reply into looking like Goop Mode when it wasn't.
    if (!ctx?.get("goopMode")) {
      return {
        hasDeck: true,
        goopModeActive: false,
        query,
        message: "Goop Mode is not active -- do not call suggest-cards right now. Respond in normal text instead.",
        results: [],
      };
    }

    const deck = await getRequestDeck(ctx);
    if (!deck) {
      return { hasDeck: false, goopModeActive: true, query, results: [] };
    }

    const inDeckIds = new Set([
      ...deck.commanders.map((c) => c.id),
      ...deck.cards.map((e) => e.card.id),
    ]);

    const [{ results: matches, timing }, comboCheck] = await Promise.all([
      searchCardsByText(query, {
        colorIdentity: deck.colorIdentity,
        excludeIds: Array.from(inDeckIds),
        limit: 6,
        maxPriceUsd,
      }),
      findCombosForDeck([...inDeckIds], deck.colorIdentity, { assembledLimit: 0, nearCompleteLimit: 50 }),
    ]);

    // Cards one piece away from a real combo you already own -- keyed by
    // the missing card's oracle_id so this only fires on a reliable match,
    // never a fuzzy name guess.
    const comboByCardId = new Map<string, { ownedPieces: string; produces: string }>();
    for (const combo of comboCheck.nearComplete) {
      if (!combo.missingCardId) continue;
      const ownedPieces = combo.cardNames.filter((n) => n !== combo.missingCardName).join(" + ");
      comboByCardId.set(combo.missingCardId, { ownedPieces, produces: combo.produces.join(", ") });
    }

    let message: string | undefined;
    if (matches.length === 0) {
      message = `Nothing matched "${query}" within your commander's colors -- try different wording (e.g. a card type, color, or theme like "ramp" or "card draw").`;
    }

    return {
      hasDeck: true,
      goopModeActive: true,
      deckId: deck.id,
      query,
      message,
      results: matches.map((card) => {
        const combo = comboByCardId.get(card.id);
        const reason = combo
          ? `Completes a combo with your ${combo.ownedPieces} → ${combo.produces}.`
          : `Similarity match for "${query}" within your colors.`;
        return {
          cardId: card.id,
          name: card.name,
          manaCost: card.manaCost,
          type: card.type,
          rarity: card.rarity,
          imageUrl: card.imageUrl,
          priceUsd: card.priceUsd,
          reason,
        };
      }),
      ragTimingMs: {
        embed: timing.embedMs,
        vectorQuery: timing.vectorQueryMs,
        hydrate: timing.hydrateMs,
        total: timing.totalMs,
      },
    };
  },
});
