"use client";

import { useState } from "react";
import type { DeckDetail } from "@/lib/decks/types";

export interface GoopCardResult {
  cardId: string;
  name: string;
  manaCost: string;
  type: string;
  rarity: string;
  imageUrl: string;
  reason?: string;
}

export function GoopCardGrid({
  results,
  deckId,
  message,
  onAdded,
}: {
  results: GoopCardResult[];
  deckId: string | null;
  message?: string;
  onAdded?: (updatedDeck?: DeckDetail) => void;
}) {
  if (results.length === 0) {
    return (
      <div style={{ color: "var(--text-muted)", fontSize: "0.85rem", padding: "0.5rem" }}>
        {message ?? "No matching cards found."}
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "0.75rem",
        marginBottom: "0.5rem",
      }}
    >
      {results.map((card) => (
        <GoopCard key={card.cardId} card={card} deckId={deckId} onAdded={onAdded} />
      ))}
    </div>
  );
}

function GoopCard({
  card,
  deckId,
  onAdded,
}: {
  card: GoopCardResult;
  deckId: string | null;
  onAdded?: (updatedDeck?: DeckDetail) => void;
}) {
  const [state, setState] = useState<"idle" | "adding" | "added" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAdd = async () => {
    if (!deckId || state === "adding" || state === "added") return;
    setState("adding");
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/decks/${deckId}/cards/quick-add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cardId: card.cardId }),
      });
      if (!res.ok) {
        // Server errors carry a human-readable reason (off-color, singleton
        // duplicate, deck deleted) -- show it instead of a bare "Failed".
        setErrorMsg((await res.text()).slice(0, 120) || "Failed — try again");
        setState("error");
        return;
      }
      const data = (await res.json().catch(() => null)) as { deck?: DeckDetail } | null;
      setState("added");
      onAdded?.(data?.deck);
    } catch {
      setErrorMsg("Network error — try again");
      setState("error");
    }
  };

  return (
    <div
      style={{
        position: "relative",
        width: 160,
        borderRadius: "10px",
        overflow: "hidden",
        border: "1px solid var(--border)",
        background: "var(--bg-elev-2)",
      }}
    >
      <img
        src={card.imageUrl}
        alt={card.name}
        loading="lazy"
        style={{ width: "100%", display: "block" }}
      />
      {card.reason && (
        <div
          style={{
            padding: "0.35rem 0.4rem",
            fontSize: "0.7rem",
            lineHeight: 1.3,
            color: "var(--text-muted)",
            background: "var(--bg-elev)",
          }}
        >
          {card.reason}
        </div>
      )}
      <button
        type="button"
        onClick={handleAdd}
        disabled={state === "adding" || state === "added"}
        title={state === "added" ? "Added" : "Add to deck"}
        aria-label={
          state === "added"
            ? `${card.name} added to deck`
            : `Add ${card.name} to deck`
        }
        style={{
          position: "absolute",
          top: 6,
          right: 6,
          width: 36,
          height: 36,
          borderRadius: "50%",
          border: "none",
          background: state === "added" ? "var(--mana-g)" : "rgba(46, 160, 67, 0.92)",
          color: "white",
          fontSize: "1.1rem",
          fontWeight: 700,
          lineHeight: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: state === "added" ? "default" : "pointer",
          boxShadow: "0 1px 4px rgba(0,0,0,0.4)",
        }}
      >
        {state === "adding" ? "…" : state === "added" ? "✓" : "+"}
      </button>
      {state === "error" && (
        <div
          style={{
            position: "absolute",
            bottom: 0,
            left: 0,
            right: 0,
            background: "rgba(200, 50, 50, 0.85)",
            color: "white",
            fontSize: "0.65rem",
            padding: "0.15rem 0.3rem",
            textAlign: "center",
          }}
        >
          {errorMsg ?? "Failed — try again"}
        </div>
      )}
    </div>
  );
}
