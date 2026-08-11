export type CardCategory =
  | "Creature"
  | "Planeswalker"
  | "Battle"
  | "Instant"
  | "Sorcery"
  | "Artifact"
  | "Enchantment"
  | "Land"
  | "Other";

// Order decklists are conventionally grouped in.
export const CATEGORY_ORDER: CardCategory[] = [
  "Creature",
  "Planeswalker",
  "Battle",
  "Instant",
  "Sorcery",
  "Artifact",
  "Enchantment",
  "Land",
  "Other",
];

// "Artifact Creature -- Human Soldier" files under Creature, matching how
// EDH decklists are conventionally organized -- creature-ness dominates.
export function getPrimaryCategory(type: string): CardCategory {
  if (type.includes("Creature")) return "Creature";
  if (type.includes("Planeswalker")) return "Planeswalker";
  if (type.includes("Battle")) return "Battle";
  if (type.includes("Instant")) return "Instant";
  if (type.includes("Sorcery")) return "Sorcery";
  if (type.includes("Artifact")) return "Artifact";
  if (type.includes("Enchantment")) return "Enchantment";
  if (type.includes("Land")) return "Land";
  return "Other";
}
