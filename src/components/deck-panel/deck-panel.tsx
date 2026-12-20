"use client";

import { useState } from "react";
import type { DeckDetail, DeckSummary } from "@/lib/decks/types";
import { CommanderCard } from "./commander-card";
import { CardList } from "./card-list";
import { DeckSwitcher } from "./deck-switcher";
import { CreateDeckModal } from "./create-deck-modal";
import { RenameDeleteControls } from "./rename-delete-controls";
import { ExportDeckButton } from "./export-deck-button";
import { DeckTelemetry } from "./deck-telemetry";

export function DeckPanel({
  decks,
  activeDeck,
  loadError,
  onRetry,
  onDeckStateChange,
  className,
}: {
  decks: DeckSummary[];
  activeDeck: DeckDetail | null | undefined;
  loadError: boolean;
  onRetry: () => void;
  onDeckStateChange: () => void;
  // "deck-panel[ open]" from the layout -- drives the mobile drawer CSS.
  className?: string;
}) {
  const [showCreate, setShowCreate] = useState(false);

  const handleSelect = async (deckId: string) => {
    await fetch(`/api/decks/${deckId}/activate`, { method: "POST" });
    onDeckStateChange();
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
            onClick={onRetry}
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
              color: "var(--accent-ink)",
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
        <ActiveDeckBody
          key={activeDeck.id}
          deck={activeDeck}
          onDeckStateChange={onDeckStateChange}
        />
      )}

      {showCreate && (
        <CreateDeckModal
          onCreated={() => {
            setShowCreate(false);
            onDeckStateChange();
          }}
          onClose={() => setShowCreate(false)}
        />
      )}
    </aside>
  );
}

// Keyed by deck.id in DeckPanel so inline filter text, rename form, and
// card-list animation baselines reset cleanly on every deck switch.
function ActiveDeckBody({
  deck,
  onDeckStateChange,
}: {
  deck: DeckDetail;
  onDeckStateChange: () => void;
}) {
  const [filter, setFilter] = useState("");
  const mainboardCount = deck.cards.reduce((sum, e) => sum + e.qty, 0);

  return (
    <>
      <div style={{ fontWeight: 600, fontSize: "1rem", marginBottom: "0.25rem" }}>
        {deck.name}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
        <RenameDeleteControls
          deck={deck}
          onRenamed={onDeckStateChange}
          onDeleted={onDeckStateChange}
        />
        <ExportDeckButton deck={deck} />
      </div>

      <CommanderCard commanders={deck.commanders} />

      <DeckTelemetry deck={deck} />

      <div
        style={{
          fontSize: "0.7rem",
          color: "var(--text-muted)",
          textTransform: "uppercase",
          marginBottom: "0.4rem",
        }}
      >
        Cards ({mainboardCount})
      </div>

      {deck.cards.length > 0 && (
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter cards by name or type…"
          aria-label="Filter deck cards"
          style={{
            width: "100%",
            background: "var(--bg-elev-2)",
            border: "1px solid var(--border)",
            color: "var(--text)",
            borderRadius: "4px",
            padding: "0.35rem 0.5rem",
            fontSize: "0.78rem",
            marginBottom: "0.6rem",
          }}
        />
      )}

      <CardList cards={deck.cards} filter={filter} />
    </>
  );
}
