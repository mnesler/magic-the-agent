"use client";

import { useCallback, useEffect, useState } from "react";
import type { DeckChangeProposal, DeckDetail, DeckSummary } from "@/lib/decks/types";
import { CommanderCard } from "./commander-card";
import { CardList } from "./card-list";
import { DiffView } from "./diff-view";
import { DeckSwitcher } from "./deck-switcher";
import { CreateDeckModal } from "./create-deck-modal";
import { RenameDeleteControls } from "./rename-delete-controls";

export function DeckPanel({ refreshKey }: { refreshKey: number }) {
  const [decks, setDecks] = useState<DeckSummary[]>([]);
  const [activeDeck, setActiveDeck] = useState<DeckDetail | null | undefined>(undefined);
  const [proposal, setProposal] = useState<DeckChangeProposal | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [localVersion, setLocalVersion] = useState(0);
  const bump = () => setLocalVersion((v) => v + 1);

  const load = useCallback(async () => {
    const [decksRes, activeRes] = await Promise.all([
      fetch("/api/decks"),
      fetch("/api/decks/active"),
    ]);
    if (!decksRes.ok || !activeRes.ok) return;
    const { decks: deckList } = await decksRes.json();
    const { deck } = await activeRes.json();
    setDecks(deckList);
    setActiveDeck(deck);
    if (deck) {
      const propRes = await fetch(`/api/decks/${deck.id}/proposals`);
      if (propRes.ok) {
        const { proposal: p } = await propRes.json();
        setProposal(p);
      }
    } else {
      setProposal(null);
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

  const handleApprove = async () => {
    if (!activeDeck || !proposal) return;
    await fetch(`/api/decks/${activeDeck.id}/proposals/${proposal.id}/approve`, {
      method: "POST",
    });
    bump();
  };

  const handleReject = async () => {
    if (!activeDeck || !proposal) return;
    await fetch(`/api/decks/${activeDeck.id}/proposals/${proposal.id}/reject`, {
      method: "POST",
    });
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

          {proposal && (
            <DiffView proposal={proposal} onApprove={handleApprove} onReject={handleReject} />
          )}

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
