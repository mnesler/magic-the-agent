import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { createDeck } from "@/lib/decks/deck-service";
import { resolveCardByName } from "@/lib/cards/card-repo";
import { ValidationError } from "@/lib/decks/errors";
import { getUserId, pinActiveDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";

export const createDeckTool = createTool({
  id: "create-deck",
  description:
    "Create a brand-new empty deck with 1-2 named commanders and make it the user's active deck. Use when the user asks to start/create a new deck around a commander. Commander names must be exact card names; the tool resolves and validates them (must be commander-eligible). For importing a full pasted decklist use import-decklist instead.",
  inputSchema: z.object({
    name: z.string().describe("The deck's name"),
    commanderNames: z
      .array(z.string())
      .min(1)
      .max(2)
      .describe("1 or 2 exact commander card names"),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    error: z.string().optional(),
    deckId: z.string().optional(),
    deckName: z.string().optional(),
    commanders: z.array(z.string()).optional(),
    colorIdentity: z.string().optional(),
    message: z.string().optional(),
  }),
  execute: async ({ name, commanderNames }, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const userId = getUserId(ctx);

    const commanderIds: string[] = [];
    for (const n of commanderNames) {
      const card = await resolveCardByName(n);
      if (!card) {
        return { success: false, error: `Card not found: "${n}" -- check the exact name.` };
      }
      commanderIds.push(card.id);
    }

    try {
      const deck = await createDeck(userId, name, commanderIds);
      // The new deck is now active -- re-pin so later tool calls in this
      // same turn read it instead of the previously pinned deck.
      pinActiveDeck(ctx, deck.id);
      return {
        success: true,
        deckId: deck.id,
        deckName: deck.name,
        commanders: deck.commanders.map((c) => c.name),
        colorIdentity: deck.colorIdentity.join(""),
        message: "This deck is now the active deck.",
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof ValidationError ? err.message : "Could not create the deck -- try again.",
      };
    }
  },
});
