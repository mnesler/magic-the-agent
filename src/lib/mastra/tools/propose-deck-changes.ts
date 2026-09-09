import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { proposeChanges } from "@/lib/decks/deck-service";
import { getCardsByIds, resolveCardByName } from "@/lib/cards/card-repo";
import {
  getRequestDeck,
  getThreadId,
  getUserId,
  type ChatRequestContext,
} from "@/lib/mastra/deck-context";

const changeEntry = z.object({
  name: z
    .string()
    .optional()
    .describe("Exact card name (preferred). The tool resolves names itself -- no lookup-card needed first."),
  cardId: z
    .string()
    .optional()
    .describe("Card id from an earlier tool result. Only needed when you don't have the exact name."),
  qty: z
    .number()
    .int()
    .optional()
    .describe(
      "Copies. Adds default to 1; only basic lands and 'any number' cards may exceed 1. For removes, omit to remove ALL copies.",
    ),
  reason: z.string().optional().describe("One short clause on why this card"),
});

const entryOut = z.object({
  cardId: z.string(),
  name: z.string(),
  qty: z.number(),
  manaCost: z.string(),
  type: z.string(),
  imageUrl: z.string(),
  reason: z.string().optional(),
});

const rejectedOut = z.array(z.object({ cardId: z.string(), reason: z.string() }));

export const proposeDeckChangesTool = createTool({
  id: "propose-deck-changes",
  description:
    "Propose a batch of card additions and/or removals to the user's active deck for approval. Give each entry an exact card NAME (preferred -- the tool resolves names itself, do NOT call lookup-card first for cards you already know) or a card id from an earlier tool result. Use qty for multiple copies: only basic lands (Plains/Island/Swamp/Mountain/Forest) and 'a deck can have any number' cards may have qty > 1 -- everything else is singleton in Commander. Bulk requests like 'add 40 lands' are one single call, e.g. adds: [{name:'Forest',qty:13},{name:'Plains',qty:13},{name:'Swamp',qty:14}]. Omitting qty on a remove removes ALL copies. Give each add and remove a short one-clause reason so the user sees why each card was suggested. Removals may only target mainboard cards, never a commander. Off-color additions and unresolvable names are rejected automatically and reported back in rejectedAdds/rejectedRemoves -- relay those to the user. If NOTHING could be proposed, the response has no proposalId and a `message` explaining why -- relay it, don't claim you proposed anything. The user must approve or reject the whole batch in chat before anything changes.",
  inputSchema: z.object({
    adds: z.array(changeEntry).default([]).describe("Cards to add"),
    removes: z.array(changeEntry).default([]).describe("Cards to remove from the mainboard"),
    summary: z
      .string()
      .describe("One short sentence explaining the overall rationale, shown to the user above the diff"),
  }),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    // Which deck this proposal targets -- the client must approve/reject
    // against THIS deck, not whichever deck is active when the user clicks.
    deckId: z.string().optional(),
    deckName: z.string().optional(),
    proposalId: z.string().optional(),
    summary: z.string().optional(),
    message: z
      .string()
      .optional()
      .describe("Set when nothing could be proposed -- explain this to the user instead of claiming a proposal was made"),
    adds: z.array(entryOut).optional(),
    removes: z.array(entryOut).optional(),
    rejectedAdds: rejectedOut.optional(),
    rejectedRemoves: rejectedOut.optional(),
    deckSizeNow: z.number().optional().describe("Current deck size including commander(s) — the proposal is NOT counted"),
    sizeIfApproved: z.number().optional().describe("What the deck size will be IF the user approves this proposal"),
    slotsRemainingIfApproved: z
      .number()
      .optional()
      .describe("Cards still needed to reach exactly 100 after approval. Relay these numbers verbatim — never compute counts yourself"),
  }),
  execute: async ({ adds, removes, summary }, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const userId = getUserId(ctx);
    const deck = await getRequestDeck(ctx);
    if (!deck) {
      return { hasDeck: false };
    }

    // A proposal was already created earlier in THIS turn. Creating another
    // would supersede it before the user ever saw its Approve button (small
    // models retry the tool mid-turn; test1 lost 5 batches this way).
    if (ctx?.get("proposalCreatedThisTurn")) {
      return {
        hasDeck: true,
        deckId: deck.id,
        deckName: deck.name,
        message:
          "A proposal was already created this turn and is awaiting the user's Approve/Reject click — do NOT call propose-deck-changes or fill-deck again. Tell the user to decide on the proposal card above; a new batch can be proposed next turn.",
      };
    }

    // Resolve name-based entries to card ids. Removes resolve against the
    // deck's own card list first (exact, cheap, immune to DFC quirks);
    // adds go through the conservative repo resolver. Unresolvable names
    // are reported as rejections rather than silently dropped.
    const deckByName = new Map(
      deck.cards.map((e) => [e.card.name.toLowerCase(), e.card.id]),
    );
    const unresolvedAdds: { cardId: string; reason: string }[] = [];
    const unresolvedRemoves: { cardId: string; reason: string }[] = [];

    const resolveEntries = async (
      entries: { name?: string; cardId?: string; qty?: number; reason?: string }[],
      kind: "add" | "remove",
    ) => {
      const resolved: { cardId: string; qty?: number; reason?: string }[] = [];
      for (const entry of entries ?? []) {
        if (entry.cardId) {
          resolved.push({ cardId: entry.cardId, qty: entry.qty, reason: entry.reason });
          continue;
        }
        if (!entry.name) continue; // neither name nor id -- nothing to do
        const fromDeck = kind === "remove" ? deckByName.get(entry.name.toLowerCase()) : undefined;
        const card = fromDeck ? { id: fromDeck } : await resolveCardByName(entry.name);
        if (!card) {
          (kind === "add" ? unresolvedAdds : unresolvedRemoves).push({
            cardId: entry.name,
            reason: `card not found: ${entry.name}`,
          });
          continue;
        }
        resolved.push({ cardId: card.id, qty: entry.qty, reason: entry.reason });
      }
      return resolved;
    };

    const [resolvedAdds, resolvedRemoves] = await Promise.all([
      resolveEntries(adds ?? [], "add"),
      resolveEntries(removes ?? [], "remove"),
    ]);

    const { proposal, rejectedAdds, rejectedRemoves } = await proposeChanges({
      deckId: deck.id,
      userId,
      threadId: getThreadId(ctx) ?? undefined,
      adds: resolvedAdds,
      removes: resolvedRemoves,
      summary,
    });

    // Service-level rejections carry raw card ids -- swap in names so the
    // agent (and the Skipped line in the diff card) shows "Plains" instead
    // of a UUID.
    const rejectedIdSet = [...rejectedAdds, ...rejectedRemoves].map((r) => r.cardId);
    const rejectedNameMap = await getCardsByIds(rejectedIdSet);
    const named = (r: { cardId: string; reason: string }) => ({
      cardId: rejectedNameMap.get(r.cardId)?.name ?? r.cardId,
      reason: r.reason,
    });
    const allRejectedAdds = [...unresolvedAdds, ...rejectedAdds.map(named)];
    const allRejectedRemoves = [...unresolvedRemoves, ...rejectedRemoves.map(named)];

    if (!proposal) {
      // Every requested add/remove was rejected (bad name/id, off-color,
      // singleton dupe, or not in the deck) -- nothing was created. No
      // proposalId means the client renders no diff card at all; the model
      // must explain why instead of claiming a proposal exists.
      const details = [
        ...allRejectedAdds.map((r) => `${r.cardId} (${r.reason})`),
        ...allRejectedRemoves.map((r) => `${r.cardId} (${r.reason})`),
      ];
      return {
        hasDeck: true,
        deckId: deck.id,
        deckName: deck.name,
        message:
          details.length > 0
            ? `Nothing could be proposed -- every card was rejected: ${details.join(", ")}`
            : "Nothing could be proposed -- no valid adds or removes were given.",
        rejectedAdds: allRejectedAdds,
        rejectedRemoves: allRejectedRemoves,
      };
    }

    ctx?.set("proposalCreatedThisTurn", proposal.id);

    // Size ledger computed server-side so the model relays instead of doing
    // arithmetic (which it reliably gets wrong across turns).
    const deckSizeNow =
      deck.commanders.length + deck.cards.reduce((sum, e) => sum + e.qty, 0);
    const addQty = proposal.adds.reduce((sum, e) => sum + (e.qty ?? 1), 0);
    const removeQty = proposal.removes.reduce((sum, e) => sum + (e.qty ?? 1), 0);
    const sizeIfApproved = deckSizeNow + addQty - removeQty;

    // proposal.adds/removes already carry name/qty/manaCost/type/imageUrl --
    // deck-service hydrates every proposal it returns, so no lookup here.
    return {
      hasDeck: true,
      deckId: deck.id,
      deckName: deck.name,
      proposalId: proposal.id,
      summary: proposal.summary ?? "",
      adds: proposal.adds,
      removes: proposal.removes,
      rejectedAdds: allRejectedAdds,
      rejectedRemoves: allRejectedRemoves,
      deckSizeNow,
      sizeIfApproved,
      slotsRemainingIfApproved: 100 - sizeIfApproved,
    };
  },
});
