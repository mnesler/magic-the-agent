"use client";

import { useEffect, useRef, useState } from "react";
import { CATEGORY_ORDER, getPrimaryCategory, type CardCategory } from "@/lib/decks/categorize";
import { CardNameSpan } from "@/components/card-name-span";
import { ManaCost } from "@/components/mana-cost";
import type { MTGCard } from "@/lib/cards/types";
import type { DeckCardEntry } from "@/lib/decks/types";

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

const ENTER_MS = 700;
const LEAVE_MS = 500;

type Phase = "entering" | "stable" | "leaving";
type Row = { card: MTGCard; qty: number; phase: Phase };

const toRows = (entries: DeckCardEntry[], phase: Phase = "stable"): Row[] =>
  entries.map((e) => ({ card: e.card, qty: e.qty, phase }));

// Diffs the incoming card list against the previous one so a card that just
// got approved/quick-added animates in and a removed card animates out,
// instead of the list silently snapping to its new contents on every
// refetch (the deck panel replaces its whole card array on every change).
// A qty-only change (e.g. 13x -> 12x Forest) keeps the row stable and just
// re-renders the badge.
export function CardList({
  cards,
  filter = "",
}: {
  cards: DeckCardEntry[];
  filter?: string;
}) {
  const [rows, setRows] = useState<Row[]>(() => toRows(cards));
  const prevCardsRef = useRef<DeckCardEntry[]>(cards);
  const isFirstRender = useRef(true);
  const timeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      prevCardsRef.current = cards;
      return;
    }
    const prevCards = prevCardsRef.current;
    prevCardsRef.current = cards;

    const prevIds = new Set(prevCards.map((e) => e.card.id));
    const newIds = new Set(cards.map((e) => e.card.id));
    const removedEntries = prevCards.filter((e) => !newIds.has(e.card.id));
    const enteringIds = new Set(
      cards.filter((e) => !prevIds.has(e.card.id)).map((e) => e.card.id),
    );

    if (enteringIds.size === 0 && removedEntries.length === 0) {
      setRows(toRows(cards));
      return;
    }

    setRows([
      ...cards.map((e) => ({
        card: e.card,
        qty: e.qty,
        phase: (enteringIds.has(e.card.id) ? "entering" : "stable") as Phase,
      })),
      ...toRows(removedEntries, "leaving"),
    ]);

    for (const t of timeoutsRef.current) clearTimeout(t);
    timeoutsRef.current = [];

    if (enteringIds.size > 0) {
      timeoutsRef.current.push(
        setTimeout(() => {
          setRows((prev) =>
            prev.map((r) => (enteringIds.has(r.card.id) ? { ...r, phase: "stable" } : r)),
          );
        }, ENTER_MS),
      );
    }
    if (removedEntries.length > 0) {
      const removedIds = new Set(removedEntries.map((e) => e.card.id));
      timeoutsRef.current.push(
        setTimeout(() => {
          setRows((prev) => prev.filter((r) => !(r.phase === "leaving" && removedIds.has(r.card.id))));
        }, LEAVE_MS),
      );
    }
  }, [cards]);

  useEffect(() => {
    return () => {
      for (const t of timeoutsRef.current) clearTimeout(t);
    };
  }, []);

  const query = filter.trim().toLowerCase();
  const visibleRows = query
    ? rows.filter(
        (r) =>
          r.card.name.toLowerCase().includes(query) ||
          r.card.type.toLowerCase().includes(query),
      )
    : rows;

  if (query && visibleRows.length === 0) {
    return (
      <div style={{ color: "var(--text-muted)", fontSize: "0.8rem", padding: "0.4rem 0" }}>
        No cards match &ldquo;{filter.trim()}&rdquo;.
      </div>
    );
  }

  const byCategory = new Map<CardCategory, Row[]>();
  for (const row of visibleRows) {
    const cat = getPrimaryCategory(row.card.type);
    const list = byCategory.get(cat) ?? [];
    list.push(row);
    byCategory.set(cat, list);
  }

  return (
    <div>
      {CATEGORY_ORDER.filter((cat) => byCategory.has(cat)).map((cat) => {
        const catRows = byCategory.get(cat)!;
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
              {cat} (
              {catRows
                .filter((r) => r.phase !== "leaving")
                .reduce((sum, r) => sum + r.qty, 0)}
              )
            </div>
            <ul style={{ listStyle: "none", padding: 0 }}>
              {catRows.map(({ card, qty, phase }) => (
                <li
                  key={card.id}
                  className={
                    phase === "entering" ? "card-row-enter" : phase === "leaving" ? "card-row-leave" : undefined
                  }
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
                      {qty > 1 && (
                        <span
                          style={{
                            fontVariantNumeric: "tabular-nums",
                            fontSize: "0.75rem",
                            color: "var(--accent)",
                            marginRight: "0.35rem",
                          }}
                        >
                          {qty}x
                        </span>
                      )}
                      <CardNameSpan imageUrl={card.imageUrl}>{card.name}</CardNameSpan>
                    </div>
                    <span style={{ fontVariantNumeric: "tabular-nums", fontSize: "0.7rem", color: "var(--text-muted)" }}>
                      <ManaCost cost={card.manaCost} />
                    </span>
                  </div>
                  <span
                    title={card.rarity}
                    role="img"
                    aria-label={`Rarity: ${card.rarity}`}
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
