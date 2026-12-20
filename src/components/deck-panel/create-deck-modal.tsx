"use client";

import { useEffect, useRef, useState } from "react";
import { ManaCost } from "@/components/mana-cost";
import type { MTGCard } from "@/lib/cards/types";

export function CreateDeckModal({
  onCreated,
  onClose,
}: {
  onCreated: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOutsideRef = useRef(false);
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MTGCard[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<MTGCard[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Open as a native top-layer modal dialog on mount. Native showModal()
  // provides focus trapping, inert background, Esc dismissal, and focus
  // return automatically without manual listeners or ARIA overrides.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      dialog.showModal();
    }

    // Light-dismiss fallback for browsers without closedby="any" (e.g. Safari).
    if ("closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent): boolean => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownOutsideRef.current = e.target === dialog && isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pointerDownOutsideRef.current && e.target === dialog && isOutside(e)) {
        dialog.close();
      }
      pointerDownOutsideRef.current = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  // ~2000 real commander-eligible cards can't be listed client-side at
  // once -- debounced live search against the real catalog instead, with
  // AbortController so stale responses cannot overwrite newer queries.
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const controller = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/cards/commanders?q=${encodeURIComponent(trimmed)}&limit=20`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : { results: [] }))
        .then((data) => {
          if (!controller.signal.aborted) {
            setResults(data.results ?? []);
          }
        })
        .catch((err) => {
          if (err?.name !== "AbortError" && !controller.signal.aborted) {
            setResults([]);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 300);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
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

  const closeDialog = () => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    } else {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="mta-dialog"
      aria-labelledby="create-deck-title"
      onClose={onClose}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        style={{
          padding: "1.25rem",
        }}
      >
        <h1
          id="create-deck-title"
          style={{
            fontSize: "1rem",
            fontWeight: 600,
            marginBottom: "0.75rem",
            color: "var(--text)",
          }}
        >
          New Deck
        </h1>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Deck name"
          aria-label="Deck name"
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
            Commander rules require both commanders to share a pairing ability
            (Partner, Friends Forever, Choose a Background, or Doctor&apos;s
            Companion).
          </div>
        )}

        {selected.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginBottom: "0.5rem" }}>
            {selected.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => toggle(c)}
                aria-label={`Remove ${c.name}`}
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
          aria-label="Search commanders"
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

        {error && (
          <div role="alert" style={{ color: "#ff8888", fontSize: "0.75rem", marginBottom: "0.5rem" }}>
            {error}
          </div>
        )}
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
            onClick={closeDialog}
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
    </dialog>
  );
}
