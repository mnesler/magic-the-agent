import type { MTGCard } from "@/lib/cards/types";

const ARCHETYPE_RULES: {
  key: string;
  label: string;
  minCount: number;
  pattern: RegExp;
}[] = [
  {
    key: "ramp",
    label: "Big-mana / ramp shell",
    minCount: 4,
    pattern: /\badd\b[^.]*\bmana\b|search your library for a[^.]*\bland\b/i,
  },
  {
    key: "tax",
    label: "Stax / tax prison",
    minCount: 2,
    pattern: /you may pay \{|spells your opponents cast cost \{\d+\} more/i,
  },
  {
    key: "card-advantage",
    label: "Card-advantage engine",
    minCount: 4,
    pattern: /draw a card|draw two cards|draw cards equal/i,
  },
  {
    key: "tutor",
    label: "Tutor-heavy combo line",
    minCount: 2,
    pattern: /search your library for (a|an) (card|instant|sorcery|creature|artifact|enchantment)/i,
  },
  {
    key: "proliferate",
    label: "Proliferate / counters",
    minCount: 2,
    pattern: /proliferate/i,
  },
  {
    key: "sacrifice",
    label: "Sacrifice / aristocrats",
    minCount: 3,
    pattern: /sacrifice (a|another)/i,
  },
];

export function isLandCard(card: Pick<MTGCard, "type">): boolean {
  return card.type.includes("Land");
}

export function verdictFor(archetypeCount: number, assembledCount: number): string {
  if (assembledCount >= 2) {
    return `High power — ${assembledCount} real combos assembled in this deck, plus ${archetypeCount} supporting engine(s). Likely cEDH-adjacent.`;
  }
  if (assembledCount === 1) {
    return `Mid-to-high power — one real combo is fully assembled, plus ${archetypeCount} supporting engine(s).`;
  }
  if (archetypeCount >= 3) {
    return "High power — multiple overlapping engines, though no fully-assembled combo was found. Cuttable at casual tables, strong at cEDH-adjacent tables.";
  }
  if (archetypeCount === 2) {
    return "Mid-power — focused strategy with redundancy.";
  }
  return "Casual — single-archetype, light interaction.";
}

// Pure deck-metric calculation: average CMC and mana curve are computed
// strictly over nonland spells (including 37 zero-CMC lands pulls average
// CMC down by ~1.2 and misleads mana-curve guidance). Archetype detection
// requires density thresholds rather than triggering from a single card.
export function computeDeckAnalysis(allCards: MTGCard[]): {
  themes: string[];
  archetypes: string[];
  averageCmc: number;
  curve: Record<string, number>;
  colorCount: Record<string, number>;
} {
  const nonLands = allCards.filter((c) => !isLandCard(c));

  const curve: Record<string, number> = {};
  let cmcSum = 0;
  for (const c of nonLands) {
    const bucket = c.cmc >= 7 ? "7+" : String(Math.floor(c.cmc));
    curve[bucket] = (curve[bucket] ?? 0) + 1;
    cmcSum += c.cmc;
  }

  const averageCmc =
    nonLands.length > 0 ? Math.round((cmcSum / nonLands.length) * 10) / 10 : 0;

  const colorCount: Record<string, number> = {};
  for (const c of allCards) {
    for (const color of c.colors) {
      colorCount[color] = (colorCount[color] ?? 0) + 1;
    }
  }

  // Scale thresholds slightly down for tiny partial decks (< 15 nonlands) so
  // small starter shells still surface clear themes without singletons firing.
  const smallDeck = nonLands.length < 15;
  const themes: string[] = [];
  const archetypes: string[] = [];
  for (const rule of ARCHETYPE_RULES) {
    const required = smallDeck ? Math.min(2, rule.minCount) : rule.minCount;
    const matches = nonLands.reduce(
      (count, c) => count + (rule.pattern.test(c.text) || rule.pattern.test(c.type) ? 1 : 0),
      0,
    );
    if (matches >= required) {
      themes.push(rule.key);
      archetypes.push(rule.label);
    }
  }
  if (archetypes.length === 0) archetypes.push("Midrange");

  return { themes, archetypes, averageCmc, curve, colorCount };
}
