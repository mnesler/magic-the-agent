"use client";

import { useEffect, useState } from "react";
import { ManaCost } from "@/components/mana-cost";
import type { MTGCard } from "@/lib/cards/types";

export function CreateDeckModal({
  onCreated,
  onClose,
}: {
  onCreated: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MTGCard[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<MTGCard[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Escape closes the modal, matching the click-on-backdrop affordance.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // ~2000 real commander-eligible cards can't be listed client-side at
  // once -- debounced live search against the real catalog instead.
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      fetch(`/api/cards/commanders?q=${encodeURIComponent(trimmed)}&limit=20`)
        .then((res) => (res.ok ? res.json() : { results: [] }))
        .then((data) => setResults(data.results ?? []))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const toggle = (card: MTGCard) => {
    setSelected((prev) => {
      if (prev.some((c) => c.id === card.id)) return prev.filter((c) => c.id !== card.id);
      if (prev.length >= 2) return prev;
      return [...prev, card];
    });
  };

  const submit = async () => {
    if (!name.trim() || selected.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/decks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          commanderCardIds: selected.map((c) => c.id),
        }),
      });
      if (!res.ok) {
        setError(await res.text());
        return;
      }
      onCreated();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 50,
      }}
      onClick={onClose}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        style={{
          background: "var(--bg-elev)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "1.25rem",
          width: 380,
          maxWidth: "92vw",
          maxHeight: "80vh",
          overflowY: "auto",
        }}
      >
        <div style={{ fontWeight: 600, marginBottom: "0.75rem" }}>New Deck</div>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Deck name"
          autoFocus
          style={{
            width: "100%",
            background: "var(--bg-elev-2)",
            border: "1px solid var(--border)",
            color: "var(--text)",
            borderRadius: "6px",
            padding: "0.5rem",
            fontSize: "0.9rem",
            marginBottom: "0.75rem",
          }}
        />

        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.4rem" }}>
          Pick 1 or 2 commanders ({selected.length}/2 selected)
        </div>

        {selected.length === 2 && (
          <div
            style={{
              fontSize: "0.72rem",
              color: "var(--accent-bright)",
              border: "1px solid var(--accent)",
              borderRadius: "4px",
              padding: "0.3rem 0.5rem",
              marginBottom: "0.5rem",
            }}
          >
            Two commanders are only legal if both have Partner (or a similar
            pairing ability) — otherwise creation will be rejected.
          </div>
        )}

        {selected.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginBottom: "0.5rem" }}>
            {selected.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => toggle(c)}
                style={{
                  background: "var(--accent)",
                  color: "var(--accent-ink)",
                  border: "none",
                  borderRadius: "999px",
                  padding: "0.2rem 0.6rem",
                  fontSize: "0.75rem",
                  fontWeight: 600,
                }}
              >
                {c.name} ✕
              </button>
            ))}
          </div>
        )}

        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search commanders by name..."
          onKeyDown={(e) => {
            // Enter here means "search", not "create the deck".
            if (e.key === "Enter") e.preventDefault();
          }}
          style={{
            width: "100%",
            background: "var(--bg-elev-2)",
            border: "1px solid var(--border)",
            color: "var(--text)",
            borderRadius: "6px",
            padding: "0.5rem",
            fontSize: "0.85rem",
            marginBottom: "0.5rem",
          }}
        />

        <div style={{ maxHeight: 220, overflowY: "auto", marginBottom: "0.75rem" }}>
          {searching && (
            <div style={{ color: "var(--text-muted)", fontSize: "0.75rem", padding: "0.25rem 0" }}>
              Searching…
            </div>
          )}
          {!searching && query.trim() && results.length === 0 && (
            <div style={{ color: "var(--text-muted)", fontSize: "0.75rem", padding: "0.25rem 0" }}>
              No commanders matched.
            </div>
          )}
          {results.map((card) => {
            const isSelected = selected.some((c) => c.id === card.id);
            return (
              <label
                key={card.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.4rem",
                  fontSize: "0.85rem",
                  padding: "0.25rem 0",
                }}
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggle(card)}
                  disabled={!isSelected && selected.length >= 2}
                />
                {card.name}{" "}
                <span style={{ color: "var(--text-muted)", fontFamily: "monospace", fontSize: "0.75rem" }}>
                  <ManaCost cost={card.manaCost} />
                </span>
              </label>
            );
          })}
        </div>

        {error && <div style={{ color: "#ff8888", fontSize: "0.75rem", marginBottom: "0.5rem" }}>{error}</div>}
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button
            type="submit"
            disabled={busy || !name.trim() || selected.length === 0}
            style={{
              flex: 1,
              background: "var(--accent)",
              color: "var(--accent-ink)",
              border: "none",
              borderRadius: "6px",
              padding: "0.5rem",
              fontWeight: 600,
              opacity: busy || !name.trim() || selected.length === 0 ? 0.5 : 1,
            }}
          >
            {busy ? "Creating…" : "Create"}
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              flex: 1,
              background: "transparent",
              color: "var(--text-muted)",
              border: "1px solid var(--border)",
              borderRadius: "6px",
              padding: "0.5rem",
            }}
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
