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
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";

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
      <h2 className="section-label" style={{ fontSize: "var(--fs-xs)", marginBottom: "0.5rem" }}>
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
        <Alert tone="error" style={{ marginBottom: "1rem" }}>
          <span>Couldn’t load your decks.</span>
          <Button variant="ghost" size="sm" onClick={onRetry}>
            Retry
          </Button>
        </Alert>
      )}

      {!loadError && activeDeck === undefined && <DeckSkeleton />}

      {!loadError && activeDeck === null && (
        <>
          <p style={{ color: "var(--text-muted)", fontSize: "var(--fs-sm)", marginBottom: "1rem" }}>
            No deck yet — create one to get started.
          </p>
          <Button variant="primary" onClick={() => setShowCreate(true)} style={{ width: "100%" }}>
            + Create a deck
          </Button>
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

// Placeholder shaped like the loaded panel (name, commander art, rows) so
// the sidebar doesn't jump when the deck arrives.
function DeckSkeleton() {
  return (
    <div role="status" aria-label="Loading deck" style={{ display: "grid", gap: "0.5rem" }}>
      <span className="skeleton" style={{ height: "1.1rem", width: "60%" }} />
      <span className="skeleton" style={{ height: "0.8rem", width: "40%" }} />
      <span className="skeleton" style={{ aspectRatio: "5 / 4", width: "100%", borderRadius: "var(--radius-lg)" }} />
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} className="skeleton" style={{ height: "1.6rem", width: "100%" }} />
      ))}
    </div>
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
      <div style={{ fontWeight: 700, fontSize: "var(--fs-lg)", marginBottom: "0.25rem", overflowWrap: "anywhere" }}>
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

      <div className="section-label">Cards ({mainboardCount})</div>

      {deck.cards.length > 0 && (
        <input
          type="search"
          className="input"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter cards by name or type…"
          aria-label="Filter deck cards"
          style={{ marginBottom: "0.6rem" }}
        />
      )}

      <CardList cards={deck.cards} filter={filter} />
    </>
  );
}
