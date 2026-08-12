import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { RequestContext } from "@mastra/core/request-context";
import { importDecklist } from "@/lib/decks/deck-service";
import { ValidationError } from "@/lib/decks/errors";

export const importDecklistTool = createTool({
  id: "import-decklist",
  description:
    "Bulk-create a new deck from a pasted plain-text decklist (one card per line, an optional leading quantity like \"1 Sol Ring\", and an optional \"Commander:\" section header naming the commander(s)). Use this the moment the user pastes something that looks like a decklist -- many lines, each a card name -- and asks you to import, build, or create a deck from it. This creates and activates the deck immediately; it does not need approval since the user explicitly supplied the list.",
  inputSchema: z.object({
    decklistText: z.string().describe("The raw pasted decklist text, unmodified"),
    name: z.string().optional().describe("Deck name; if omitted, a generic name is used"),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    error: z.string().optional(),
    deckName: z.string().optional(),
    commanders: z.array(z.string()).optional(),
    resolvedCount: z.number().optional(),
    unresolvedNames: z.array(z.string()).optional(),
    droppedOffColor: z.array(z.string()).optional(),
  }),
  execute: async ({ decklistText, name }, { requestContext }) => {
    const userId =
      (requestContext as RequestContext<{ userId: string }> | undefined)?.get(
        "userId",
      ) ?? "anonymous";

    try {
      const result = await importDecklist(userId, name ?? "Imported Deck", decklistText);
      return {
        success: true,
        deckName: result.deck.name,
        commanders: result.deck.commanders.map((c) => c.name),
        resolvedCount: result.resolvedCount,
        unresolvedNames: result.unresolvedNames,
        droppedOffColor: result.droppedOffColor,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof ValidationError ? err.message : "Import failed -- try again.",
      };
    }
  },
});
