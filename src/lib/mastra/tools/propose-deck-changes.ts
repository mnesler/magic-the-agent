import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { proposeChanges } from "@/lib/decks/deck-service";
import { getRequestDeck, getUserId, type ChatRequestContext } from "@/lib/mastra/deck-context";

export const proposeDeckChangesTool = createTool({
  id: "propose-deck-changes",
  description:
    "Propose a batch of card additions and/or removals to the user's active deck for approval. Every added card must already have been looked up via lookup-card or suggest-cards. Give each add and remove a short one-clause reason (e.g. 'more ramp for big spells', 'weakest card in the curve') so the user can see why each specific card was suggested, not just an overall summary. Removals may only target mainboard cards, never a commander. Additions outside the commander's color identity or already in the deck are rejected automatically -- check colors first. The user must approve or reject the whole batch in the deck panel before anything changes.",
  inputSchema: z.object({
    adds: z
      .array(
        z.object({
          cardId: z.string(),
          reason: z.string().optional().describe("One short clause on why this card"),
        }),
      )
      .default([])
      .describe("Card ids (from lookup-card/suggest-cards results) to add, each with a brief reason"),
    removes: z
      .array(
        z.object({
          cardId: z.string(),
          reason: z.string().optional().describe("One short clause on why this card"),
        }),
      )
      .default([])
      .describe("Card ids currently in the mainboard to remove, each with a brief reason"),
    summary: z
      .string()
      .describe("One short sentence explaining the overall rationale, shown to the user above the diff"),
  }),
  outputSchema: z.object({
    hasDeck: z.boolean(),
    proposalId: z.string().optional(),
    summary: z.string().optional(),
    adds: z
      .array(
        z.object({
          cardId: z.string(),
          name: z.string(),
          manaCost: z.string(),
          type: z.string(),
          imageUrl: z.string(),
          reason: z.string().optional(),
        }),
      )
      .optional(),
    removes: z
      .array(
        z.object({
          cardId: z.string(),
          name: z.string(),
          manaCost: z.string(),
          type: z.string(),
          imageUrl: z.string(),
          reason: z.string().optional(),
        }),
      )
      .optional(),
    rejectedAdds: z.array(z.object({ cardId: z.string(), reason: z.string() })).optional(),
  }),
  execute: async ({ adds, removes, summary }, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const userId = getUserId(ctx);
    const deck = await getRequestDeck(ctx);
    if (!deck) {
      return { hasDeck: false };
    }

    const { proposal, rejectedAdds } = await proposeChanges({
      deckId: deck.id,
      userId,
      adds: adds ?? [],
      removes: removes ?? [],
      summary,
    });

    // proposal.adds/removes already carry name/manaCost/type/imageUrl --
    // deck-service hydrates every proposal it returns, so no lookup here.
    return {
      hasDeck: true,
      proposalId: proposal.id,
      summary: proposal.summary ?? "",
      adds: proposal.adds,
      removes: proposal.removes,
      rejectedAdds,
    };
  },
});
