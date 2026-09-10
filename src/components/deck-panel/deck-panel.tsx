"use client";

import { useCallback, useEffect, useState } from "react";
import type { DeckDetail, DeckSummary } from "@/lib/decks/types";
import { CommanderCard } from "./commander-card";
import { CardList } from "./card-list";
import { DeckSwitcher } from "./deck-switcher";
import { CreateDeckModal } from "./create-deck-modal";
import { RenameDeleteControls } from "./rename-delete-controls";
import { ExportDeckButton } from "./export-deck-button";

export function DeckPanel({
  refreshKey,
  onDeckStateChange,
  className,
}: {
  refreshKey: number;
  // Panel-driven deck changes (switch/rename/delete/create) must also reach
  // the chat pane, whose proposal/quick-add buttons POST against the active
  // deck id -- otherwise they hit the previously-active deck.
  onDeckStateChange?: () => void;
  // "deck-panel[ open]" from the layout -- drives the mobile drawer CSS.
  className?: string;
}) {
  const [decks, setDecks] = useState<DeckSummary[]>([]);
  const [activeDeck, setActiveDeck] = useState<DeckDetail | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [localVersion, setLocalVersion] = useState(0);
  // When the parent listens, its refreshKey bump triggers our reload; the
  // local version counter is the standalone fallback.
  const bump = onDeckStateChange ?? (() => setLocalVersion((v) => v + 1));

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const [decksRes, activeRes] = await Promise.all([
        fetch("/api/decks"),
        fetch("/api/decks/active"),
      ]);
      // A failed load must not strand the panel on "Loading…" forever --
      // surface it and offer a retry.
      if (!decksRes.ok || !activeRes.ok) {
        setLoadError(true);
        return;
      }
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
    } catch {
      setLoadError(true);
    }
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
      className={className}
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

      {loadError && (
        <div style={{ fontSize: "0.85rem", marginBottom: "1rem" }}>
          <div style={{ color: "var(--diff-remove-text)", marginBottom: "0.5rem" }}>
            Couldn’t load your decks.
          </div>
          <button
            type="button"
            onClick={load}
            style={{
              background: "transparent",
              border: "1px solid var(--border)",
              color: "var(--text)",
              borderRadius: "4px",
              padding: "0.25rem 0.6rem",
              fontSize: "0.8rem",
            }}
          >
            Retry
          </button>
        </div>
      )}

      {!loadError && activeDeck === undefined && (
        <div style={{ color: "var(--text-muted)", fontSize: "0.85rem" }}>Loading…</div>
      )}

      {!loadError && activeDeck === null && (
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
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <RenameDeleteControls deck={activeDeck} onRenamed={bump} onDeleted={bump} />
            <ExportDeckButton deck={activeDeck} />
          </div>

          <CommanderCard commanders={activeDeck.commanders} />

          <div
            style={{
              fontSize: "0.7rem",
              color: "var(--text-muted)",
              textTransform: "uppercase",
              marginBottom: "0.5rem",
            }}
          >
            Cards ({activeDeck.cards.reduce((sum, e) => sum + e.qty, 0)})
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
