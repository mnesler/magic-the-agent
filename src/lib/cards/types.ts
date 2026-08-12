export type ManaColor = "W" | "U" | "B" | "R" | "G" | "C";

export interface MTGCard {
  id: string; // Scryfall oracle_id -- replaces Phase 1's ad-hoc slugs
  name: string;
  manaCost: string;
  cmc: number;
  colors: ManaColor[];
  colorIdentity: ManaColor[]; // the correct field for Commander legality (distinct from colors)
  type: string;
  rarity: "common" | "uncommon" | "rare" | "mythic";
  text: string;
  imageUrl: string;
  producedMana: ManaColor[]; // what mana this card can add, if any -- for the mana-base checker
  priceUsd: number | null;
  // No `themes` field -- Scryfall has no equivalent to Phase 1's hand-curated
  // tags; analyze-deck.ts approximates the same signal via text/type regexes.
}
