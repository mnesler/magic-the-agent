import type { ManaColor, MTGCard } from "@/lib/cards/types";

export function getColorIdentity(commanders: MTGCard[]): ManaColor[] {
  const set = new Set<ManaColor>();
  for (const commander of commanders) {
    for (const color of commander.colorIdentity) set.add(color);
  }
  return Array.from(set);
}

export function isWithinColorIdentity(
  card: MTGCard,
  identity: ManaColor[],
): boolean {
  const identitySet = new Set(identity);
  return card.colorIdentity.every((color) => identitySet.has(color));
}
