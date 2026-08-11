"use client";

import { useState } from "react";
import { Show, UserButton } from "@clerk/nextjs";
import { Chat } from "./chat";
import { DeckPanel } from "@/components/deck-panel/deck-panel";

export function ChatLayout({ userId }: { userId: string }) {
  const [refreshKey, setRefreshKey] = useState(0);
  const bumpRefresh = () => setRefreshKey((k) => k + 1);

  return (
    <>
      <DeckPanel refreshKey={refreshKey} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100vh",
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
          <Show when="signed-in">
            <UserButton />
          </Show>
        </header>
        <div style={{ flex: 1, overflow: "hidden" }}>
          <Chat userId={userId} onDeckChange={bumpRefresh} />
        </div>
      </div>
    </>
  );
}
