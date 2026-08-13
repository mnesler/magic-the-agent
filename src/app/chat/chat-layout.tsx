"use client";

import { useCallback, useEffect, useState } from "react";
import { Show, UserButton } from "@clerk/nextjs";
import { Chat } from "./chat";
import { DeckPanel } from "@/components/deck-panel/deck-panel";

export function ChatLayout({ userId }: { userId: string }) {
  const [refreshKey, setRefreshKey] = useState(0);
  // Single source of truth for the active deck id -- the chat pane's
  // proposal/quick-add buttons POST against it, so it must track every way
  // the active deck can change: panel switches, agent tools, approvals.
  const [activeDeckId, setActiveDeckId] = useState<string | null>(null);
  // Mobile only: the deck panel renders as an off-canvas drawer (see
  // .deck-panel in globals.css); on desktop this state has no effect.
  const [drawerOpen, setDrawerOpen] = useState(false);

  const refreshDeckState = useCallback(async () => {
    setRefreshKey((k) => k + 1);
    try {
      const res = await fetch("/api/decks/active");
      const data = res.ok ? await res.json() : null;
      setActiveDeckId(data?.deck?.id ?? null);
    } catch {
      // keep the last known id
    }
  }, []);

  useEffect(() => {
    refreshDeckState();
  }, [refreshDeckState]);

  return (
    <>
      <DeckPanel
        className={`deck-panel${drawerOpen ? " open" : ""}`}
        refreshKey={refreshKey}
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
          <Chat userId={userId} activeDeckId={activeDeckId} onDeckChange={refreshDeckState} />
        </div>
      </div>
    </>
  );
}
