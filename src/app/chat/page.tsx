import { ChatLayout } from "./chat-layout";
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
      <ChatLayout userId={userId ?? "anonymous"} />
    </main>
  );
}
