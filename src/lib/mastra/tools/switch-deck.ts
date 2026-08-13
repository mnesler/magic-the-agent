import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { setActiveDeck } from "@/lib/decks/deck-service";
import { getUserId, pinActiveDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { resolveDeckByName } from "./deck-resolution";

export const switchDeckTool = createTool({
  id: "switch-deck",
  description:
    "Switch the user's active deck to another of their decks, by name. Executes immediately. After switching, this tool's result -- not the deck list in your instructions -- describes the current deck for the rest of this turn.",
  inputSchema: z.object({
    deckName: z.string().describe("The name of the deck to make active"),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    error: z.string().optional(),
    candidates: z.array(z.string()).optional(),
    deckName: z.string().optional(),
    commanders: z.array(z.string()).optional(),
    cardCount: z.number().optional(),
  }),
  execute: async ({ deckName }, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const userId = getUserId(ctx);

    const resolved = await resolveDeckByName(userId, deckName);
    if (!resolved.ok) {
      return { success: false, error: resolved.error, candidates: resolved.candidates };
    }

    try {
      await setActiveDeck(userId, resolved.deck.id);
      // Re-pin so later tool calls in this same turn read the new deck.
      pinActiveDeck(ctx, resolved.deck.id);
      return {
        success: true,
        deckName: resolved.deck.name,
        commanders: resolved.deck.commanders.map((c) => c.name),
        cardCount: resolved.deck.cardCount,
      };
    } catch {
      return { success: false, error: "Could not switch decks -- try again." };
    }
  },
});
