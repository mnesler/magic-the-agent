import { CATEGORY_ORDER, getPrimaryCategory, type CardCategory } from "@/lib/decks/categorize";
import { CardNameSpan } from "@/components/card-name-span";
import { ManaCost } from "@/components/mana-cost";
import type { MTGCard } from "@/lib/cards/types";

const CATEGORY_COLOR_VAR: Record<CardCategory, string> = {
  Creature: "--cat-creature",
  Planeswalker: "--cat-planeswalker",
  Battle: "--cat-battle",
  Instant: "--cat-instant",
  Sorcery: "--cat-sorcery",
  Artifact: "--cat-artifact",
  Enchantment: "--cat-enchantment",
  Land: "--cat-land",
  Other: "--cat-other",
};

const RARITY_COLOR_VAR: Record<MTGCard["rarity"], string> = {
  common: "--rarity-common",
  uncommon: "--rarity-uncommon",
  rare: "--rarity-rare",
  mythic: "--rarity-mythic",
};

export function CardList({ cards }: { cards: MTGCard[] }) {
  const byCategory = new Map<CardCategory, MTGCard[]>();
  for (const card of cards) {
    const cat = getPrimaryCategory(card.type);
    const list = byCategory.get(cat) ?? [];
    list.push(card);
    byCategory.set(cat, list);
  }

  return (
    <div>
      {CATEGORY_ORDER.filter((cat) => byCategory.has(cat)).map((cat) => {
        const catCards = byCategory.get(cat)!;
        return (
          <div key={cat} style={{ marginBottom: "0.75rem" }}>
            <div
              style={{
                fontSize: "0.7rem",
                color: "var(--text-muted)",
                textTransform: "uppercase",
                marginBottom: "0.25rem",
              }}
            >
              {cat} ({catCards.length})
            </div>
            <ul style={{ listStyle: "none", padding: 0 }}>
              {catCards.map((card) => (
                <li
                  key={card.id}
                  style={{
                    padding: "0.4rem 0.5rem",
                    marginBottom: "0.25rem",
                    background: "var(--bg-elev-2)",
                    borderRadius: "4px",
                    fontSize: "0.85rem",
                    borderLeft: `3px solid var(${CATEGORY_COLOR_VAR[cat]})`,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "0.5rem",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500 }}>
                      <CardNameSpan imageUrl={card.imageUrl}>{card.name}</CardNameSpan>
                    </div>
                    <span style={{ fontFamily: "monospace", fontSize: "0.7rem", color: "var(--text-muted)" }}>
                      <ManaCost cost={card.manaCost} />
                    </span>
                  </div>
                  <span
                    title={card.rarity}
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: `var(${RARITY_COLOR_VAR[card.rarity]})`,
                      flexShrink: 0,
                    }}
                  />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
