export type ManaColor = "W" | "U" | "B" | "R" | "G" | "C";

export interface MTGCard {
  id: string;
  name: string;
  manaCost: string;
  cmc: number;
  colors: ManaColor[];
  type: string;
  rarity: "common" | "uncommon" | "rare" | "mythic";
  text: string;
  themes: string[];
}

export interface MTGDeck {
  commander: MTGCard;
  cards: MTGCard[];
}

// Small in-memory card pool. Phase 2 will replace this with Scryfall data.
const CARDS: Record<string, MTGCard> = {
  "sol ring": {
    id: "sol-ring",
    name: "Sol Ring",
    manaCost: "{1}",
    cmc: 1,
    colors: ["C"],
    type: "Artifact",
    rarity: "mythic",
    text: "{T}: Add {C}{C}.",
    themes: ["ramp", "mana"],
  },
  ctc: {
    id: "ctc",
    name: "Chrome Mox",
    manaCost: "{0}",
    cmc: 0,
    colors: ["C"],
    type: "Artifact",
    rarity: "rare",
    text: "Imprint — When Chrome Mox enters the battlefield, you may exile a nonartifact, nonland card from your hand. {T}: Add one mana of any of the exiled card's colors.",
    themes: ["ramp", "imprint"],
  },
  "mana crypt": {
    id: "mana-crypt",
    name: "Mana Crypt",
    manaCost: "{0}",
    cmc: 0,
    colors: ["C"],
    type: "Artifact",
    rarity: "mythic",
    text: "At the beginning of your upkeep, put a storm counter on Mana Crypt, then sacrifice it if it has 3 or more storm counters on it. {T}: Add {C}{C}.",
    themes: ["ramp", "mana"],
  },
  "smothering tithe": {
    id: "smothering-tithe",
    name: "Smothering Tithe",
    manaCost: "{3}{W}",
    cmc: 4,
    colors: ["W"],
    type: "Enchantment",
    rarity: "rare",
    text: "Whenever an opponent draws a card, you may pay {2}. If you do, create a Treasure token.",
    themes: ["card-advantage", "tax"],
  },
  rhystic: {
    id: "rhystic",
    name: "Rhystic Study",
    manaCost: "{2}{U}",
    cmc: 3,
    colors: ["U"],
    type: "Enchantment",
    rarity: "rare",
    text: "Whenever an opponent casts a spell, you may pay {1}. If you do, draw a card.",
    themes: ["card-advantage", "tax"],
  },
  cyclonic: {
    id: "cyclonic",
    name: "Cyclonic Rift",
    manaCost: "{1}{U}",
    cmc: 2,
    colors: ["U"],
    type: "Instant",
    rarity: "rare",
    text: "Return target nonland permanent you don't control to its owner's hand. Overload {6}{U} (You may cast this spell for its overload cost. If you do, change its text by replacing all instances of \"target\" with \"each.\")",
    themes: ["control", "removal"],
  },
  dockside: {
    id: "dockside",
    name: "Dockside Extortionist",
    manaCost: "{1}{R}",
    cmc: 2,
    colors: ["R"],
    type: "Creature — Goblin Pirate",
    rarity: "mythic",
    text: "Whenever Dockside Extortionist attacks, create X Treasure tokens, where X is the number of artifacts and enchantments defending player controls.",
    themes: ["ramp", "treasure"],
  },
  esper: {
    id: "esper",
    name: "Esper Sentinel",
    manaCost: "{W}",
    cmc: 1,
    colors: ["W"],
    type: "Artifact Creature — Human Soldier",
    rarity: "mythic",
    text: "Whenever an opponent casts a noncreature spell, you may pay {1}. If you do, draw a card.",
    themes: ["card-advantage", "tax"],
  },
  mystic: {
    id: "mystic",
    name: "Mystical Tutor",
    manaCost: "{U}",
    cmc: 1,
    colors: ["U"],
    type: "Instant",
    rarity: "mythic",
    text: "Search your library for an instant or sorcery card, reveal it, put it into your hand, then shuffle.",
    themes: ["tutor", "card-advantage"],
  },
  vampiric: {
    id: "vampiric",
    name: "Vampiric Tutor",
    manaCost: "{B}",
    cmc: 1,
    colors: ["B"],
    type: "Instant",
    rarity: "mythic",
    text: "Search your library for a card, then shuffle and put that card on top of your library. You lose 13 life.",
    themes: ["tutor", "card-advantage"],
  },
};

// Sample Commander deck — Atraxa, Praetors' Voice (the classic).
const ATRAXA: MTGCard = {
  id: "atraxa",
  name: "Atraxa, Praetors' Voice",
  manaCost: "{G}{W}{U}{B}",
  cmc: 4,
  colors: ["W", "U", "B", "G"],
  type: "Legendary Creature — Phyrexian Angel",
  rarity: "mythic",
  text: "Flying, vigilance, menace, lifelink. At the beginning of your end step, proliferate.",
  themes: ["proliferate", "counters"],
};

export const SAMPLE_DECK: MTGDeck = {
  commander: ATRAXA,
  cards: [
    CARDS["sol ring"],
    CARDS.ctc,
    CARDS["mana crypt"],
    CARDS["smothering tithe"],
    CARDS.rhystic,
    CARDS.cyclonic,
    CARDS.dockside,
    CARDS.esper,
    CARDS.mystic,
    CARDS.vampiric,
  ],
};

export function lookupCard(query: string): MTGCard[] {
  const q = query.trim().toLowerCase();
  const matches = Object.values(CARDS).filter((c) =>
    c.name.toLowerCase().includes(q),
  );
  return matches;
}

export function getDeck(): MTGDeck {
  return SAMPLE_DECK;
}