import { redirect } from "next/navigation";
import { ChatLayout } from "./chat-layout";
import { auth } from "@clerk/nextjs/server";

export default async function ChatPage() {
  const { userId } = await auth();
  // proxy.ts already protects this route, so userId should never be null
  // here -- but silently falling back to a shared "anonymous" identity
  // would let unrelated failed-auth requests collapse into one user who
  // owns decks and threads. Fail loudly instead.
  if (!userId) redirect("/sign-in");

  return (
    <main className="app-shell">
      <ChatLayout userId={userId} />
    </main>
  );
}
