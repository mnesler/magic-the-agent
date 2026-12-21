"use client";

import { useMemo } from "react";
import { computeDeckAnalysis } from "@/lib/decks/deck-analysis";
import type { DeckDetail } from "@/lib/decks/types";

const CURVE_BUCKETS = [
  { label: "0–1", keys: ["0", "1"] },
  { label: "2", keys: ["2"] },
  { label: "3", keys: ["3"] },
  { label: "4", keys: ["4"] },
  { label: "5", keys: ["5"] },
  { label: "6", keys: ["6"] },
  { label: "7+", keys: ["7+"] },
] as const;

export function DeckTelemetry({ deck }: { deck: DeckDetail }) {
  const stats = useMemo(() => {
    const mainboardCount = deck.cards.reduce((sum, e) => sum + e.qty, 0);
    const totalSize = deck.commanders.length + mainboardCount;

    // Expand quantities so computeDeckAnalysis weights stacked basics/cards accurately.
    const expanded = [
      ...deck.commanders,
      ...deck.cards.flatMap((e) => Array.from({ length: e.qty }, () => e.card)),
    ];
    const analysis = computeDeckAnalysis(expanded);

    let priceSum = 0;
    let pricedCards = 0;
    for (const c of deck.commanders) {
      if (typeof c.priceUsd === "number") {
        priceSum += c.priceUsd;
        pricedCards += 1;
      }
    }
    for (const e of deck.cards) {
      if (typeof e.card.priceUsd === "number") {
        priceSum += e.card.priceUsd * e.qty;
        pricedCards += e.qty;
      }
    }

    const buckets = CURVE_BUCKETS.map((b) => ({
      label: b.label,
      count: b.keys.reduce((sum, k) => sum + (analysis.curve[k] ?? 0), 0),
    }));
    const maxBucket = Math.max(1, ...buckets.map((b) => b.count));

    return {
      totalSize,
      averageCmc: analysis.averageCmc,
      priceUsd: pricedCards > 0 ? priceSum : null,
      buckets,
      maxBucket,
      hasCurve: buckets.some((b) => b.count > 0),
    };
  }, [deck]);

  const sizeColor =
    stats.totalSize === 100
      ? "var(--diff-add-text)"
      : stats.totalSize > 100
        ? "var(--diff-remove-text)"
        : "var(--text)";

  const sizeBorder =
    stats.totalSize === 100
      ? "var(--diff-add-border)"
      : stats.totalSize > 100
        ? "var(--diff-remove-border)"
        : "var(--border)";

  return (
    <section
      aria-label="Deck summary"
      style={{
        background: "var(--bg-elev-2)",
        border: "1px solid var(--border)",
        borderRadius: "6px",
        padding: "0.55rem 0.65rem",
        marginBottom: "0.75rem",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "0.4rem",
          flexWrap: "wrap",
          fontSize: "0.72rem",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <span
          title="Total cards including commanders (Commander target: 100)"
          style={{
            color: sizeColor,
            border: `1px solid ${sizeBorder}`,
            borderRadius: "999px",
            padding: "0.08rem 0.45rem",
            fontWeight: 700,
          }}
        >
          {stats.totalSize}/100
        </span>
        <span
          title="Average mana value of nonland spells"
          style={{ color: "var(--text-muted)" }}
        >
          Avg <strong style={{ color: "var(--text)" }}>{stats.averageCmc.toFixed(1)}</strong> CMC
        </span>
        {stats.priceUsd !== null && (
          <span
            title="Estimated deck value (USD)"
            style={{ color: "var(--text-muted)" }}
          >
            ${Math.round(stats.priceUsd).toLocaleString()}
          </span>
        )}
      </div>

      {stats.hasCurve && (
        <div
          aria-label="Nonland mana curve"
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${CURVE_BUCKETS.length}, 1fr)`,
            gap: "4px",
            alignItems: "end",
            marginTop: "0.55rem",
            paddingTop: "0.45rem",
            borderTop: "1px solid var(--border)",
          }}
        >
          {stats.buckets.map((bucket) => {
            const heightPx =
              bucket.count === 0 ? 2 : Math.max(4, Math.round((bucket.count / stats.maxBucket) * 28));
            return (
              <div
                key={bucket.label}
                title={`CMC ${bucket.label}: ${bucket.count} nonland spell${bucket.count === 1 ? "" : "s"}`}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: "2px",
                }}
              >
                <span
                  style={{
                    fontSize: "0.6rem",
                    fontVariantNumeric: "tabular-nums",
                    color: bucket.count > 0 ? "var(--text-muted)" : "transparent",
                    lineHeight: 1,
                  }}
                >
                  {bucket.count}
                </span>
                <div
                  style={{
                    width: "100%",
                    height: 28,
                    display: "flex",
                    alignItems: "flex-end",
                  }}
                >
                  <div
                    style={{
                      width: "100%",
                      height: heightPx,
                      borderRadius: "2px 2px 0 0",
                      background: bucket.count > 0 ? "var(--accent)" : "var(--border)",
                      opacity: bucket.count > 0 ? 0.9 : 0.4,
                    }}
                  />
                </div>
                <span
                  style={{
                    fontSize: "0.6rem",
                    fontVariantNumeric: "tabular-nums",
                    color: "var(--text-muted)",
                    lineHeight: 1,
                  }}
                >
                  {bucket.label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
