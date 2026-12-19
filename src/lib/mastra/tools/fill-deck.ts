import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import {
  getRequestDeck,
  getThreadId,
  getUserId,
  type ChatRequestContext,
} from "@/lib/mastra/deck-context";
import { proposeChanges, getPendingProposal } from "@/lib/decks/deck-service";
import {
  getCardByName,
  getCardsByIds,
  searchCardsByTag,
  searchCardsByText,
} from "@/lib/cards/card-repo";
import { getCommanderSynergies } from "@/lib/cards/synergy-repo";
import { findCombosForDeck } from "@/lib/cards/combo-repo";
import type { ManaColor, MTGCard } from "@/lib/cards/types";

const DECK_TARGET = 100;
// Community-standard land count for a typical Commander deck. Filling stops
// at whichever comes first: this many total lands or the slot budget.
const LAND_TARGET = 37;

const BASIC_BY_COLOR: Record<ManaColor, string> = {
  W: "Plains",
  U: "Island",
  B: "Swamp",
  R: "Mountain",
  G: "Forest",
  C: "Wastes",
};

// Functional-glue quotas applied when filling a large hole (fractions of the
// nonland budget at the time the category is filled). Every category search
// is a deterministic confirmed-tag lookup, ranked by EDHREC play rate.
const STAPLE_CATEGORIES: { tag: string; fraction: number; cap?: number }[] = [
  { tag: "ramp", fraction: 0.3 },
  { tag: "card-draw", fraction: 0.25 },
  { tag: "removal", fraction: 0.2 },
  { tag: "board-wipe", fraction: 1, cap: 2 },
];

const entryOut = z.object({
  cardId: z.string(),
  name: z.string(),
  qty: z.number(),
  manaCost: z.string(),
  type: z.string(),
  imageUrl: z.string(),
  reason: z.string().optional(),
});

interface PickEntry {
  cardId: string;
  qty?: number;
  reason?: string;
}

const isLand = (card: Pick<MTGCard, "type">) => card.type.includes("Land");

export const fillDeckTool = createTool({
  id: "fill-deck",
  description:
    "Fill many open deck slots in ONE call, server-side — the server assembles the exact number of legal, in-color, non-duplicate cards (combo completions, EDHREC community staples for this commander, ramp/draw/removal staples, basic lands) and creates ONE proposal for the user to approve. Use for 'finish the deck', 'fill the rest', 'add 30 more cards', 'build this deck out'. Omit slots to fill to exactly 100. Never hand-pick long card lists with propose-deck-changes when this tool fits. If a proposal is already pending, its adds are carried forward automatically into the new one. Relay the returned deckSizeNow/sizeIfApproved numbers verbatim.",
  inputSchema: z.object({
    slots: z
      .number()
      .int()
      .min(1)
      .max(99)
      .optional()
      .describe(
        "How many cards to add. OMIT to fill to exactly 100 (preferred for 'finish the deck' asks). Clamped so the deck never exceeds 100.",
      ),
    focus: z
      .string()
      .optional()
      .describe(
        "Optional theme to emphasize, from the user's words, e.g. 'combo pieces', 'ramp', 'token swarm aggro'",
      ),
    includeLands: z
      .boolean()
      .optional()
      .describe(
        "Default true: basic lands are added toward a ~37-land mana base. Pass false when the user says no lands.",
      ),
    maxPriceUsd: z
      .number()
      .optional()
      .describe("If the user gave a budget, the highest USD price a picked card may have"),
  }),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    deckId: z.string().optional(),
    deckName: z.string().optional(),
    proposalId: z.string().optional(),
    summary: z.string().optional(),
    message: z
      .string()
      .optional()
      .describe("Set when nothing could be proposed or the fill came up short — relay it honestly"),
    adds: z.array(entryOut).optional(),
    removes: z.array(entryOut).optional(),
    deckSizeNow: z.number().optional().describe("Current deck size including commander(s)"),
    sizeIfApproved: z
      .number()
      .optional()
      .describe("Deck size IF the user approves this proposal — relay verbatim, never compute counts yourself"),
    slotsRemainingIfApproved: z.number().optional(),
    breakdown: z
      .object({
        carriedOverFromPending: z.number(),
        lands: z.number(),
        comboPieces: z.number(),
        focusMatches: z.number(),
        stapleCategories: z.record(z.string(), z.number()),
        commanderSynergies: z.number(),
      })
      .optional()
      .describe("Where the picked cards came from — summarize this for the user instead of listing every card"),
  }),
  execute: async ({ slots, focus, includeLands, maxPriceUsd }, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const userId = getUserId(ctx);
    const deck = await getRequestDeck(ctx);
    if (!deck) {
      return { hasDeck: false };
    }

    // Same guard as propose-deck-changes: a second proposal-creating call in
    // one turn would supersede the first before the user could click.
    if (ctx?.get("proposalCreatedThisTurn")) {
      return {
        hasDeck: true,
        deckId: deck.id,
        deckName: deck.name,
        message:
          "A proposal was already created this turn and is awaiting the user's Approve/Reject click — do NOT call fill-deck or propose-deck-changes again. Tell the user to decide on the proposal card above.",
      };
    }

    // A pending proposal is about to be superseded by the one this tool
    // creates. Fold its entries into the new batch so the user's earlier
    // un-clicked picks aren't silently destroyed (test1 lost 5 batches to
    // exactly this).
    const pending = await getPendingProposal(deck.id).catch(() => null);
    const carriedAdds = pending?.adds ?? [];
    const carriedRemoves = pending?.removes ?? [];
    const carriedAddQty = carriedAdds.reduce((s, e) => s + (e.qty ?? 1), 0);
    const carriedRemoveQty = carriedRemoves.reduce((s, e) => s + (e.qty ?? 1), 0);

    const mainboardQty = deck.cards.reduce((s, e) => s + e.qty, 0);
    const deckSizeNow = deck.commanders.length + mainboardQty;
    const slotsAvailable =
      DECK_TARGET - deckSizeNow - carriedAddQty + carriedRemoveQty;

    if (slotsAvailable <= 0) {
      return {
        hasDeck: true,
        deckId: deck.id,
        deckName: deck.name,
        deckSizeNow,
        message:
          deckSizeNow + carriedAddQty - carriedRemoveQty >= DECK_TARGET && pending
            ? `The deck is already at ${deckSizeNow} cards with a pending proposal that brings it to ${deckSizeNow + carriedAddQty - carriedRemoveQty} — nothing to fill. The user should Approve or Reject the pending proposal.`
            : `The deck is already at ${deckSizeNow}/${DECK_TARGET} cards — nothing to fill. Propose removals first if the user wants different cards.`,
      };
    }

    const target = slots != null ? Math.min(slots, slotsAvailable) : slotsAvailable;
    const clampNote =
      slots != null && slots > slotsAvailable
        ? `Requested ${slots} cards but only ${slotsAvailable} slots remain before ${DECK_TARGET}; filled ${slotsAvailable}. `
        : "";

    const exclude = new Set<string>([
      ...deck.commanders.map((c) => c.id),
      ...deck.cards.map((e) => e.card.id),
      ...carriedAdds.map((e) => e.cardId),
    ]);
    const excludeArr = () => Array.from(exclude);

    const picks: PickEntry[] = [];
    const breakdown = {
      carriedOverFromPending: carriedAdds.length,
      lands: 0,
      comboPieces: 0,
      focusMatches: 0,
      stapleCategories: {} as Record<string, number>,
      commanderSynergies: 0,
    };
    const fitsBudget = (card: MTGCard) =>
      maxPriceUsd == null ||
      card.type.includes("Basic Land") ||
      (card.priceUsd != null && card.priceUsd <= maxPriceUsd);

    // --- Phase 1: basic lands toward a ~37-land mana base ------------------
    // Only basics: their count is deterministic (any split of the identity's
    // colors is legal), which is what guarantees the batch lands on the
    // exact slot count. Nonbasic land upgrades stay a propose-deck-changes
    // conversation.
    const identityColors: ManaColor[] =
      deck.colorIdentity.length > 0 ? deck.colorIdentity : ["C"];
    const addBasics = async (count: number, reason: string) => {
      if (count <= 0) return 0;
      const perColor = Math.floor(count / identityColors.length);
      let remainder = count % identityColors.length;
      let added = 0;
      for (const color of identityColors) {
        const qty = perColor + (remainder-- > 0 ? 1 : 0);
        if (qty <= 0) continue;
        const basic = await getCardByName(BASIC_BY_COLOR[color]);
        if (!basic) continue;
        // Basics stack: if one is already in the deck or picks, proposing
        // more of it is a qty bump, always legal.
        picks.push({ cardId: basic.id, qty, reason });
        added += qty;
      }
      return added;
    };

    if (includeLands !== false) {
      const landsInDeck = deck.cards
        .filter((e) => isLand(e.card))
        .reduce((s, e) => s + e.qty, 0);
      const landsCarried = carriedAdds
        .filter((e) => isLand(e))
        .reduce((s, e) => s + (e.qty ?? 1), 0);
      const landsNeeded = Math.min(
        target,
        Math.max(0, LAND_TARGET - landsInDeck - landsCarried),
      );
      breakdown.lands = await addBasics(landsNeeded, `Mana base: toward ~${LAND_TARGET} lands`);
    }

    let remaining = target - picks.reduce((s, p) => s + (p.qty ?? 1), 0);

    // --- Phase 2: cards completing a real combo with owned pieces ----------
    if (remaining > 0) {
      const combos = await findCombosForDeck(excludeArr(), deck.colorIdentity, {
        assembledLimit: 0,
        nearCompleteLimit: 40,
      }).catch(() => ({ assembled: [], nearComplete: [] }));
      const comboCardMap =
        maxPriceUsd != null
          ? await getCardsByIds(
              combos.nearComplete
                .map((c) => c.missingCardId)
                .filter((id): id is string => Boolean(id)),
            )
          : null;
      const comboCap = Math.min(8, Math.ceil(remaining * 0.3));
      for (const combo of combos.nearComplete) {
        if (breakdown.comboPieces >= comboCap || remaining <= 0) break;
        const id = combo.missingCardId;
        if (!id || exclude.has(id)) continue;
        if (comboCardMap) {
          const card = comboCardMap.get(id);
          if (!card || !fitsBudget(card)) continue;
        }
        const missing = combo.missingCardName ?? "combo piece";
        const owned = combo.cardNames.filter((n) => n !== missing).join(" + ");
        picks.push({
          cardId: id,
          reason: `Completes a combo with your ${owned} → ${combo.produces.slice(0, 2).join(", ")}`,
        });
        exclude.add(id);
        breakdown.comboPieces++;
        remaining--;
      }
    }

    // --- Phase 3: the user's stated focus, via semantic search -------------
    if (remaining > 0 && focus) {
      const focusCap = Math.ceil(remaining * 0.4);
      const { results } = await searchCardsByText(focus, {
        colorIdentity: deck.colorIdentity,
        excludeIds: excludeArr(),
        limit: focusCap * 2,
        maxPriceUsd,
      }).catch(() => ({ results: [] as (MTGCard & { score: number })[] }));
      for (const card of results) {
        if (breakdown.focusMatches >= focusCap || remaining <= 0) break;
        if (exclude.has(card.id) || isLand(card)) continue;
        picks.push({ cardId: card.id, reason: `Matches your focus: ${focus}` });
        exclude.add(card.id);
        breakdown.focusMatches++;
        remaining--;
      }
    }

    // --- Phase 4: functional glue by confirmed tag (big holes only) --------
    if (remaining >= 6) {
      for (const { tag, fraction, cap } of STAPLE_CATEGORIES) {
        if (remaining <= 0) break;
        const quota = Math.min(cap ?? Infinity, Math.ceil(remaining * fraction));
        if (quota <= 0) continue;
        const cards = await searchCardsByTag(tag, {
          colorIdentity: deck.colorIdentity,
          excludeIds: excludeArr(),
          limit: quota * 2,
          maxPriceUsd,
        }).catch(() => [] as MTGCard[]);
        let taken = 0;
        for (const card of cards) {
          if (taken >= quota || remaining <= 0) break;
          if (exclude.has(card.id) || isLand(card)) continue;
          picks.push({ cardId: card.id, reason: `${tag} staple (EDHREC play rate)` });
          exclude.add(card.id);
          taken++;
          remaining--;
        }
        if (taken > 0) breakdown.stapleCategories[tag] = taken;
      }
    }

    // --- Phase 5: EDHREC commander synergies fill the rest -----------------
    if (remaining > 0) {
      const perCommander = await Promise.all(
        deck.commanders.map((commander) =>
          getCommanderSynergies(commander, {
            excludeIds: excludeArr(),
            limit: remaining * 3 + 20,
          }).catch(() => ({ status: "error" as const, totalDecks: null, results: [] })),
        ),
      );
      const merged = perCommander
        .flatMap((r) => r.results)
        .sort((a, b) => b.synergyScore - a.synergyScore);
      const commanderShort = deck.commanders
        .map((c) => c.name.split(" // ")[0].split(",")[0])
        .join(" / ");
      for (const entry of merged) {
        if (remaining <= 0) break;
        const card = entry.card;
        if (exclude.has(card.id) || isLand(card) || !fitsBudget(card)) continue;
        picks.push({
          cardId: card.id,
          reason: `Played in ${Math.round(entry.inclusionRate * 100)}% of ${commanderShort} decks (EDHREC)`,
        });
        exclude.add(card.id);
        breakdown.commanderSynergies++;
        remaining--;
      }
    }

    // --- Phase 6: semantic backstop, then basics, to guarantee the count ---
    if (remaining > 0) {
      const query =
        focus ??
        `powerful staple for a ${deck.commanders.map((c) => c.name).join(" and ")} Commander deck`;
      const { results } = await searchCardsByText(query, {
        colorIdentity: deck.colorIdentity,
        excludeIds: excludeArr(),
        limit: remaining * 2,
        maxPriceUsd,
      }).catch(() => ({ results: [] as (MTGCard & { score: number })[] }));
      for (const card of results) {
        if (remaining <= 0) break;
        if (exclude.has(card.id) || isLand(card)) continue;
        picks.push({ cardId: card.id, reason: `Fits the deck's strategy` });
        exclude.add(card.id);
        breakdown.focusMatches++;
        remaining--;
      }
    }
    if (remaining > 0 && includeLands !== false) {
      breakdown.lands += await addBasics(remaining, "Fills the last open slots");
      remaining = target - picks.reduce((s, p) => s + (p.qty ?? 1), 0);
    }

    if (picks.length === 0 && carriedAdds.length === 0) {
      return {
        hasDeck: true,
        deckId: deck.id,
        deckName: deck.name,
        deckSizeNow,
        message:
          "No cards could be found to fill the deck (every candidate source came up empty within the color identity/budget) — tell the user honestly and suggest loosening the budget or focus.",
      };
    }

    const summaryParts = [
      breakdown.carriedOverFromPending > 0
        ? `${breakdown.carriedOverFromPending} carried over from your pending proposal`
        : "",
      breakdown.comboPieces > 0 ? `${breakdown.comboPieces} combo pieces` : "",
      breakdown.focusMatches > 0 ? `${breakdown.focusMatches} ${focus ?? "strategy"} picks` : "",
      ...Object.entries(breakdown.stapleCategories).map(([tag, n]) => `${n} ${tag}`),
      breakdown.commanderSynergies > 0
        ? `${breakdown.commanderSynergies} EDHREC staples`
        : "",
      breakdown.lands > 0 ? `${breakdown.lands} basic lands` : "",
    ].filter(Boolean);

    const { proposal } = await proposeChanges({
      deckId: deck.id,
      userId,
      threadId: getThreadId(ctx) ?? undefined,
      adds: [
        ...carriedAdds.map((e) => ({ cardId: e.cardId, qty: e.qty, reason: e.reason })),
        ...picks,
      ],
      removes: carriedRemoves.map((e) => ({ cardId: e.cardId, qty: e.qty, reason: e.reason })),
      summary: `${clampNote}Fill the deck: ${summaryParts.join(", ")}.`,
    });

    if (!proposal) {
      return {
        hasDeck: true,
        deckId: deck.id,
        deckName: deck.name,
        deckSizeNow,
        message: "The fill batch could not be proposed (every pick was rejected) — report this honestly.",
      };
    }

    ctx?.set("proposalCreatedThisTurn", proposal.id);

    const addQty = proposal.adds.reduce((s, e) => s + (e.qty ?? 1), 0);
    const removeQty = proposal.removes.reduce((s, e) => s + (e.qty ?? 1), 0);
    const sizeIfApproved = deckSizeNow + addQty - removeQty;
    const shortfall = remaining > 0 ? `Came up ${remaining} card(s) short of the request — say so. ` : "";

    return {
      hasDeck: true,
      deckId: deck.id,
      deckName: deck.name,
      proposalId: proposal.id,
      summary: proposal.summary ?? "",
      message: clampNote || shortfall ? `${clampNote}${shortfall}`.trim() : undefined,
      adds: proposal.adds,
      removes: proposal.removes,
      deckSizeNow,
      sizeIfApproved,
      slotsRemainingIfApproved: DECK_TARGET - sizeIfApproved,
      breakdown,
    };
  },
});
