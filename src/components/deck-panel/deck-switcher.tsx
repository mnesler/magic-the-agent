"use client";

import type { DeckSummary } from "@/lib/decks/types";

const NEW_DECK_VALUE = "__new__";

export function DeckSwitcher({
  decks,
  activeDeckId,
  onSelect,
  onCreateNew,
}: {
  decks: DeckSummary[];
  activeDeckId: string | null;
  onSelect: (deckId: string) => void;
  onCreateNew: () => void;
}) {
  return (
    <select
      value={activeDeckId ?? ""}
      onChange={(e) => {
        if (e.target.value === NEW_DECK_VALUE) {
          onCreateNew();
          return;
        }
        onSelect(e.target.value);
      }}
      className="input"
      aria-label="Active deck"
      style={{ marginBottom: "0.75rem", padding: "0.4rem" }}
    >
      {decks.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name} ({d.commanders.map((c) => c.name).join(" / ")}) — {d.cardCount} cards
        </option>
      ))}
      <option value={NEW_DECK_VALUE}>+ New Deck…</option>
    </select>
  );
}
