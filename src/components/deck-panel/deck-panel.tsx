"use client";

import { useCallback, useEffect, useState } from "react";
import type { DeckDetail, DeckSummary } from "@/lib/decks/types";
import { CommanderCard } from "./commander-card";
import { CardList } from "./card-list";
import { DeckSwitcher } from "./deck-switcher";
import { CreateDeckModal } from "./create-deck-modal";
import { RenameDeleteControls } from "./rename-delete-controls";

// The "Proposed Changes" diff view (DiffView, plus the proposal fetch/
// approve/reject wiring that used to live here) is temporarily disabled --
// it's moving to a new location. The component and its API routes are
// untouched; only this panel's wiring was removed.
export function DeckPanel({ refreshKey }: { refreshKey: number }) {
  const [decks, setDecks] = useState<DeckSummary[]>([]);
  const [activeDeck, setActiveDeck] = useState<DeckDetail | null | undefined>(undefined);
  const [showCreate, setShowCreate] = useState(false);
  const [localVersion, setLocalVersion] = useState(0);
  const bump = () => setLocalVersion((v) => v + 1);

  const load = useCallback(async () => {
    const [decksRes, activeRes] = await Promise.all([
      fetch("/api/decks"),
      fetch("/api/decks/active"),
    ]);
    if (!decksRes.ok || !activeRes.ok) return;
    let { decks: deckList } = await decksRes.json();
    const { deck } = await activeRes.json();
    // First-ever load for a user races these two requests: /api/decks/active
    // auto-seeds a deck row if none exists yet, but the parallel /api/decks
    // list query can complete before that seed transaction commits and see
    // nothing. If we got a deck back but an empty list, that seed just
    // landed -- refetch once now that it's there.
    if (deckList.length === 0 && deck) {
      const retryRes = await fetch("/api/decks");
      if (retryRes.ok) {
        deckList = (await retryRes.json()).decks;
      }
    }
    setDecks(deckList);
    setActiveDeck(deck);
  }, []);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, refreshKey, localVersion]);

  const handleSelect = async (deckId: string) => {
    await fetch(`/api/decks/${deckId}/activate`, { method: "POST" });
    bump();
  };

  return (
    <aside
      style={{
        background: "var(--bg-elev)",
        borderRight: "1px solid var(--border)",
        padding: "1rem",
        overflowY: "auto",
      }}
    >
      <h2
        style={{
          fontSize: "0.85rem",
          color: "var(--text-muted)",
          textTransform: "uppercase",
          letterSpacing: "0.05em",
          marginBottom: "0.5rem",
        }}
      >
        Decks
      </h2>

      {decks.length > 0 && (
        <DeckSwitcher
          decks={decks}
          activeDeckId={activeDeck?.id ?? null}
          onSelect={handleSelect}
          onCreateNew={() => setShowCreate(true)}
        />
      )}

      {activeDeck === undefined && (
        <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>Loading…</div>
      )}

      {activeDeck === null && (
        <>
          <div style={{ color: "var(--text-muted)", fontSize: "0.85rem", marginBottom: "1rem" }}>
            No deck yet — create one to get started.
          </div>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            style={{
              width: "100%",
              background: "var(--accent)",
              color: "white",
              border: "none",
              borderRadius: "6px",
              padding: "0.5rem",
              fontWeight: 600,
            }}
          >
            + Create a deck
          </button>
        </>
      )}

      {activeDeck && (
        <>
          <div style={{ fontWeight: 600, fontSize: "1rem", marginBottom: "0.25rem" }}>
            {activeDeck.name}
          </div>
          <RenameDeleteControls deck={activeDeck} onRenamed={bump} onDeleted={bump} />

          <CommanderCard commanders={activeDeck.commanders} />

          <div
            style={{
              fontSize: "0.7rem",
              color: "var(--text-muted)",
              textTransform: "uppercase",
              marginBottom: "0.5rem",
            }}
          >
            Cards ({activeDeck.cards.length})
          </div>
          <CardList cards={activeDeck.cards} />
        </>
      )}

      {showCreate && (
        <CreateDeckModal
          onCreated={() => {
            setShowCreate(false);
            bump();
          }}
          onClose={() => setShowCreate(false)}
        />
      )}
    </aside>
  );
}
