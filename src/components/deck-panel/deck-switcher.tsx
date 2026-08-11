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
      style={{
        width: "100%",
        background: "var(--bg-elev-2)",
        color: "var(--text)",
        border: "1px solid var(--border)",
        borderRadius: "6px",
        padding: "0.4rem",
        fontSize: "0.85rem",
        marginBottom: "0.75rem",
      }}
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
