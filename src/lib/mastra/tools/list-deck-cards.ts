import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { getRequestDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";

// Output is deliberately lean: no per-card id or imageUrl, no commander
// oracle text. The system prompt's deck block already carries ids, types,
// and commander text, and every extra field here is paid for three times --
// in the LLM's context window, in Mastra message storage, and in every
// subsequent client payload (a full result used to run ~26k chars for a
// 100-card deck, and ministral has retried this tool 3x in one turn).
// Known trade-off: chat.tsx's buildCardImageMap can no longer harvest
// hover-preview imageUrls from this tool's results -- previews still
// resolve from lookup-card/suggest-cards/propose-deck-changes parts.
export const listDeckCardsTool = createTool({
  id: "list-deck-cards",
  description:
    "List every card in the user's currently loaded Commander deck (including its commander(s)), with prices. Use this when the user asks about their deck contents, wants to know what's in it, asks what the deck is worth, or you need to inspect what cards are available before suggesting substitutions or additions.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    // True when this turn already returned the same deck's full list -- the
    // arrays are empty then and the earlier result should be reused.
    alreadyListed: z.boolean().optional(),
    message: z.string().optional(),
    commanders: z.array(
      z.object({
        name: z.string(),
        priceUsd: z.number().nullable(),
      }),
    ),
    cards: z.array(
      z.object({
        name: z.string(),
        qty: z.number(),
        manaCost: z.string(),
        type: z.string(),
        priceUsd: z.number().nullable(),
      }),
    ),
    cardCount: z.number(),
    totalPriceUsd: z.number().nullable(),
  }),
  execute: async (_input, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const deck = await getRequestDeck(ctx);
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
    const cardCount = deck.cards.reduce((sum, e) => sum + e.qty, 0);

    // Once-per-turn guard: within a single request the deck list cannot
    // change except via a deck-management tool that re-pins the active
    // deck -- so an identical repeat call (small models retry tools
    // mid-turn) gets a compact pointer back to the earlier result instead
    // of another multi-kilobyte listing. Keyed on deck id, not a boolean,
    // so a mid-turn switch/import legitimately re-lists the NEW deck.
    if (ctx?.get("listedDeckCardsForDeckId") === deck.id) {
      return {
        hasDeck: true,
        alreadyListed: true,
        message:
          "Deck list already returned earlier this turn — reuse that result; the totals below are still current.",
        commanders: [],
        cards: [],
        cardCount,
        totalPriceUsd,
      };
    }
    ctx?.set("listedDeckCardsForDeckId", deck.id);

    return {
      hasDeck: true,
      commanders: deck.commanders.map((c) => ({
        name: c.name,
        priceUsd: c.priceUsd,
      })),
      cards: deck.cards.map(({ card: c, qty }) => ({
        name: c.name,
        qty,
        manaCost: c.manaCost,
        type: c.type,
        priceUsd: c.priceUsd,
      })),
      cardCount,
      totalPriceUsd,
    };
  },
});
