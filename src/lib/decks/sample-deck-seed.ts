// Seed template for a brand-new user's first deck (see
// deck-service.ts's getActiveDeck auto-seed path). Referenced by card NAME,
// not id -- resolved via getCardByName at seed time, so it survives any
// future re-ingest changing underlying oracle_ids.
export const SAMPLE_DECK_SEED = {
  name: "My First Deck",
  commanderNames: ["Atraxa, Praetors' Voice"],
  cardNames: [
    "Sol Ring",
    "Chrome Mox",
    "Mana Crypt",
    "Smothering Tithe",
    "Rhystic Study",
    "Cyclonic Rift",
    "Esper Sentinel",
    "Mystical Tutor",
    "Vampiric Tutor",
  ],
};
