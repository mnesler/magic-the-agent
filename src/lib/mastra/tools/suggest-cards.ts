import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { searchCardsByText } from "@/lib/cards/card-repo";
import { findCombosForDeck } from "@/lib/cards/combo-repo";
import {
  ensureCommanderSynergiesFresh,
  getSynergyScores,
} from "@/lib/cards/synergy-repo";

const RESULT_LIMIT = 6;
// Over-fetch semantic candidates so the synergy re-rank below has real
// choices to promote -- re-ranking exactly RESULT_LIMIT rows could only
// reorder them, never surface a community staple from rank 7-18.
const CANDIDATE_POOL = 18;
// Blend weights: semantic relevance still dominates (the user asked for
// "ramp", not "popular cards"), but among comparably relevant cards the
// ones this commander's community actually plays rise to the top.
const SEMANTIC_WEIGHT = 0.6;
const SYNERGY_WEIGHT = 0.4;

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

    const [{ results: semanticMatches, timing }, comboCheck] = await Promise.all([
      searchCardsByText(query, {
        colorIdentity: deck.colorIdentity,
        excludeIds: Array.from(inDeckIds),
        limit: CANDIDATE_POOL,
        maxPriceUsd,
      }),
      findCombosForDeck([...inDeckIds], deck.colorIdentity, { assembledLimit: 0, nearCompleteLimit: 50 }),
      // Warm the synergy cache for the deck's commander(s) -- a no-op DB
      // read except the very first Goop query against a commander. Failures
      // just mean no synergy boost this turn, never a failed suggestion.
      ...deck.commanders.map((c) => ensureCommanderSynergiesFresh(c).catch(() => undefined)),
    ]);

    // Phase-2 blended ranking: cosine similarity x EDHREC play-rate for
    // this commander. Cards the community doesn't chart keep their pure
    // semantic score (synergy term 0) rather than being penalized out.
    const synergyByCard = await getSynergyScores(
      deck.commanders.map((c) => c.id),
      semanticMatches.map((m) => m.id),
    );
    const matches = semanticMatches
      .map((card) => {
        const synergy = synergyByCard.get(card.id);
        const synergyNorm = synergy ? Math.min(Math.max(synergy.synergyScore, 0), 1) : 0;
        return {
          ...card,
          synergy,
          blendedScore: SEMANTIC_WEIGHT * card.score + SYNERGY_WEIGHT * synergyNorm,
        };
      })
      .sort((a, b) => b.blendedScore - a.blendedScore)
      .slice(0, RESULT_LIMIT);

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
        // Reason priority: a completable combo beats a play-rate stat beats
        // a bare similarity note. The 5% floor keeps fringe stats ("played
        // in 1% of decks") from reading like an endorsement.
        const commanderShortName = deck.commanders
          .map((c) => c.name.split(" // ")[0].split(",")[0])
          .join(" / ");
        const reason = combo
          ? `Completes a combo with your ${combo.ownedPieces} → ${combo.produces}.`
          : card.synergy && card.synergy.inclusionRate >= 0.05
            ? `Played in ${Math.round(card.synergy.inclusionRate * 100)}% of ${commanderShortName} decks — matches "${query}".`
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
