import { listDecks } from "@/lib/decks/deck-service";
import type { DeckSummary } from "@/lib/decks/types";

// Resolves a user-supplied deck name to one of the user's decks:
// case-insensitive exact match first, then a unique substring match.
// Ambiguity or a miss returns the candidate list so the agent can ask the
// user instead of guessing at which deck to mutate.
export async function resolveDeckByName(
  userId: string,
  deckName: string,
): Promise<
  | { ok: true; deck: DeckSummary }
  | { ok: false; error: string; candidates: string[] }
> {
  const decks = await listDecks(userId);
  const needle = deckName.trim().toLowerCase();
  if (!needle) {
    return {
      ok: false,
      error: "Deck name cannot be empty -- ask the user which deck they mean.",
      candidates: decks.map((d) => d.name),
    };
  }

  const exact = decks.filter((d) => d.name.toLowerCase() === needle);
  if (exact.length === 1) return { ok: true, deck: exact[0] };
  if (exact.length > 1) {
    return {
      ok: false,
      error: `Multiple decks are named "${deckName}" -- ask the user which one (by commander).`,
      candidates: exact.map((d) => `${d.name} (${d.commanders.map((c) => c.name).join(" / ") || "no commander"})`),
    };
  }

  const partial = decks.filter((d) => d.name.toLowerCase().includes(needle));
  if (partial.length === 1) return { ok: true, deck: partial[0] };

  return {
    ok: false,
    error:
      partial.length > 1
        ? `"${deckName}" matches several decks -- ask the user which one.`
        : `No deck named "${deckName}" found.`,
    candidates: (partial.length > 1 ? partial : decks).map((d) => d.name),
  };
}
