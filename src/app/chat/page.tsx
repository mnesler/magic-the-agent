import { Chat } from "./chat";
import { DeckPanel } from "@/components/deck-panel";
import { Show, UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";

export default async function ChatPage() {
  const { userId } = await auth();

  return (
    <main
      style={{
        display: "grid",
        gridTemplateColumns: "300px 1fr",
        height: "100vh",
        width: "100%",
      }}
    >
      <DeckPanel />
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
          <Chat userId={userId ?? "anonymous"} />
        </div>
      </div>
    </main>
  );
}