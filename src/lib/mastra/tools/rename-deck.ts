import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { renameDeck } from "@/lib/decks/deck-service";
import { getRequestDeck, getUserId, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { resolveDeckByName } from "./deck-resolution";

export const renameDeckTool = createTool({
  id: "rename-deck",
  description:
    "Rename one of the user's decks. Omit deckName to rename the currently active deck. Executes immediately -- no approval step.",
  inputSchema: z.object({
    newName: z.string().describe("The new deck name"),
    deckName: z
      .string()
      .optional()
      .describe("Which deck to rename; omit for the active deck"),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    error: z.string().optional(),
    candidates: z.array(z.string()).optional(),
    oldName: z.string().optional(),
    newName: z.string().optional(),
  }),
  execute: async ({ newName, deckName }, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const userId = getUserId(ctx);

    let deckId: string;
    let oldName: string;
    if (deckName) {
      const resolved = await resolveDeckByName(userId, deckName);
      if (!resolved.ok) {
        return { success: false, error: resolved.error, candidates: resolved.candidates };
      }
      deckId = resolved.deck.id;
      oldName = resolved.deck.name;
    } else {
      const deck = await getRequestDeck(ctx);
      if (!deck) return { success: false, error: "No deck is currently loaded." };
      deckId = deck.id;
      oldName = deck.name;
    }

    try {
      const deck = await renameDeck(userId, deckId, newName.trim());
      return { success: true, oldName, newName: deck.name };
    } catch {
      return { success: false, error: "Could not rename the deck -- try again." };
    }
  },
});
