import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { deleteDeck, getActiveDeckReadOnly } from "@/lib/decks/deck-service";
import { getUserId, pinActiveDeck, type ChatRequestContext } from "@/lib/mastra/deck-context";
import { userConfirmedDeletion } from "@/lib/decks/delete-confirmation";
import { resolveDeckByName } from "./deck-resolution";

export const deleteDeckTool = createTool({
  id: "delete-deck",
  description:
    "Permanently delete one of the user's decks, by name. DESTRUCTIVE and irreversible. Call with confirm: false first -- it returns the deck's details WITHOUT deleting so you can ask the user to confirm. Only call with confirm: true after the user has explicitly confirmed the deletion in this conversation (e.g. 'yes, delete it'). Never pass confirm: true in the same turn the user first asked unless they already explicitly said to delete it without asking.",
  inputSchema: z.object({
    deckName: z.string().describe("The name of the deck to delete"),
    confirm: z
      .boolean()
      .default(false)
      .describe("false = dry run (report what would be deleted, ask the user). true = actually delete; only after explicit user confirmation."),
  }),
  outputSchema: z.object({
    deleted: z.boolean(),
    requiresConfirmation: z.boolean().optional(),
    error: z.string().optional(),
    candidates: z.array(z.string()).optional(),
    deckName: z.string().optional(),
    cardCount: z.number().optional(),
    newActiveDeckName: z.string().optional(),
    message: z.string().optional(),
  }),
  execute: async ({ deckName, confirm }, { requestContext, agent }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const userId = getUserId(ctx);

    const resolved = await resolveDeckByName(userId, deckName);
    if (!resolved.ok) {
      return { deleted: false, error: resolved.error, candidates: resolved.candidates };
    }

    // The model sometimes repeats the dry run after an explicit "yes"; the conversation is the source of truth.
    const confirmed =
      confirm === true || userConfirmedDeletion(agent?.messages, resolved.deck.name);

    if (!confirmed) {
      return {
        deleted: false,
        requiresConfirmation: true,
        deckName: resolved.deck.name,
        cardCount: resolved.deck.cardCount,
        message: `Nothing was deleted. Ask the user to confirm deleting "${resolved.deck.name}" (${resolved.deck.cardCount} cards) -- then call again with confirm: true.`,
      };
    }

    try {
      await deleteDeck(resolved.deck.id, userId);
      // Read the fallback active deck WITHOUT auto-seeding -- calling
      // getActiveDeck() here would immediately recreate the Atraxa sample
      // deck when the user deletes their last deck.
      const nowActive = await getActiveDeckReadOnly(userId);
      pinActiveDeck(ctx, nowActive?.id ?? null);
      return {
        deleted: true,
        deckName: resolved.deck.name,
        newActiveDeckName: nowActive?.name,
        message: nowActive
          ? `Deleted. The active deck is now "${nowActive.name}".`
          : "Deleted. The user has no decks left.",
      };
    } catch {
      return { deleted: false, error: "Could not delete the deck -- try again." };
    }
  },
});
