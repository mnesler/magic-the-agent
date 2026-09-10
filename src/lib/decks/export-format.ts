import type { DeckDetail } from "./types";

// "Commander" / "Deck" section headers, one card per line as "<qty> <name>"
// -- this is the shape both Moxfield's plaintext deck import and MTG
// Arena's own Commander/Brawl deck export use, so a single format pastes
// cleanly into either without per-target variants.
export function formatDecklistForExport(deck: DeckDetail): string {
  const commanderLines = deck.commanders.map((c) => `1 ${c.name}`).join("\n");
  const cardLines = deck.cards.map((e) => `${e.qty} ${e.card.name}`).join("\n");
  return ["Commander", commanderLines, "", "Deck", cardLines].join("\n");
}
