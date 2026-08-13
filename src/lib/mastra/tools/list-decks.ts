import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { listDecks } from "@/lib/decks/deck-service";
import { getUserId, type ChatRequestContext } from "@/lib/mastra/deck-context";

export const listDecksTool = createTool({
  id: "list-decks",
  description:
    "List all of the user's decks (name, commanders, card count, and which one is active). Use when the user asks what decks they have, or before switching/renaming/deleting a deck by name.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    decks: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        commanders: z.array(z.string()),
        cardCount: z.number(),
        isActive: z.boolean(),
      }),
    ),
  }),
  execute: async (_input, { requestContext }) => {
    const ctx = requestContext as RequestContext<ChatRequestContext> | undefined;
    const decks = await listDecks(getUserId(ctx));
    return {
      decks: decks.map((d) => ({
        id: d.id,
        name: d.name,
        commanders: d.commanders.map((c) => c.name),
        cardCount: d.cardCount,
        isActive: d.isActive,
      })),
    };
  },
});
