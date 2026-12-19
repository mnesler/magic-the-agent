"use client";

import { useCallback, useEffect, useState } from "react";
import { Show, UserButton } from "@clerk/nextjs";
import type { DeckDetail, DeckSummary } from "@/lib/decks/types";
import { Chat } from "./chat";
import { DeckPanel } from "@/components/deck-panel/deck-panel";

export function ChatLayout({ userId }: { userId: string }) {
  // Single source of truth for the user's decks and active deck -- shared by
  // DeckPanel and Chat (for activeDeckId + card-hover images) so every deck
  // switch or approval does 1 coordinated fetch instead of 3 redundant ones.
  const [decks, setDecks] = useState<DeckSummary[]>([]);
  const [activeDeck, setActiveDeck] = useState<DeckDetail | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  // Mobile only: the deck panel renders as an off-canvas drawer (see
  // .deck-panel in globals.css); on desktop this state has no effect.
  const [drawerOpen, setDrawerOpen] = useState(false);

  const refreshDeckState = useCallback(async () => {
    setLoadError(false);
    try {
      const [decksRes, activeRes] = await Promise.all([
        fetch("/api/decks"),
        fetch("/api/decks/active"),
      ]);
      if (!decksRes.ok || !activeRes.ok) {
        setLoadError(true);
        return;
      }
      let { decks: deckList } = (await decksRes.json()) as { decks: DeckSummary[] };
      const { deck } = (await activeRes.json()) as { deck: DeckDetail | null };
      // First-ever load for a user races these two requests: /api/decks/active
      // auto-seeds a deck row if none exists yet, but the parallel /api/decks
      // list query can complete before that seed transaction commits and see
      // nothing. Refetch the summary list once if that happened.
      if (deckList.length === 0 && deck) {
        const retryRes = await fetch("/api/decks");
        if (retryRes.ok) {
          deckList = ((await retryRes.json()) as { decks: DeckSummary[] }).decks;
        }
      }
      setDecks(deckList);
      setActiveDeck(deck);
    } catch {
      setLoadError(true);
    }
  }, []);

  // When an approve or quick-add POST already returns the updated DeckDetail,
  // apply it directly to state with 0 extra GET round trips.
  const handleDeckChange = useCallback(
    (updatedDeck?: DeckDetail) => {
      if (!updatedDeck) {
        void refreshDeckState();
        return;
      }
      setActiveDeck((prev) => (prev && prev.id === updatedDeck.id ? updatedDeck : prev));
      const newCount = updatedDeck.cards.reduce((sum, e) => sum + e.qty, 0);
      setDecks((prev) =>
        prev.map((d) =>
          d.id === updatedDeck.id
            ? { ...d, name: updatedDeck.name, cardCount: newCount, updatedAt: updatedDeck.updatedAt }
            : d,
        ),
      );
    },
    [refreshDeckState],
  );

  useEffect(() => {
    let active = true;
    Promise.all([fetch("/api/decks"), fetch("/api/decks/active")])
      .then(async ([decksRes, activeRes]) => {
        if (!active) return;
        if (!decksRes.ok || !activeRes.ok) {
          setLoadError(true);
          return;
        }
        let { decks: deckList } = (await decksRes.json()) as { decks: DeckSummary[] };
        const { deck } = (await activeRes.json()) as { deck: DeckDetail | null };
        if (deckList.length === 0 && deck) {
          const retryRes = await fetch("/api/decks");
          if (retryRes.ok) {
            deckList = ((await retryRes.json()) as { decks: DeckSummary[] }).decks;
          }
        }
        if (!active) return;
        setDecks(deckList);
        setActiveDeck(deck);
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      <DeckPanel
        className={`deck-panel${drawerOpen ? " open" : ""}`}
        decks={decks}
        activeDeck={activeDeck}
        loadError={loadError}
        onRetry={refreshDeckState}
        onDeckStateChange={refreshDeckState}
      />
      {drawerOpen && (
        <button
          type="button"
          className="deck-panel-backdrop"
          aria-label="Close deck panel"
          onClick={() => setDrawerOpen(false)}
        />
      )}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100%",
          minHeight: 0,
          background: "var(--bg)",
        }}
      >
        <header
          style={{
            display: "flex",
            justifyContent: "flex-end",
            alignItems: "center",
            padding: "0.75rem 1rem",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <button
            type="button"
            className="deck-panel-toggle"
            onClick={() => setDrawerOpen((o) => !o)}
            style={{
              background: "transparent",
              border: "1px solid var(--border)",
              color: "var(--text)",
              borderRadius: "4px",
              padding: "0.25rem 0.6rem",
              fontSize: "0.8rem",
              marginRight: "auto",
            }}
          >
            ☰ Decks
          </button>
          <Show when="signed-in">
            <UserButton />
          </Show>
        </header>
        <div style={{ flex: 1, overflow: "hidden" }}>
          <Chat
            userId={userId}
            activeDeck={activeDeck ?? null}
            onDeckChange={handleDeckChange}
          />
        </div>
      </div>
    </>
  );
}
