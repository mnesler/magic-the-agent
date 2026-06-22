import { Show } from "@clerk/nextjs";
import Link from "next/link";

export default function Home() {
  return (
    <main className="landing">
      <h1>Magic the Agent</h1>
      <p>
        An AI-powered MTG Commander deck assistant. Load a deck, ask anything.
        Streamed responses, tool calls, multi-turn context.
      </p>
      <Show
        when="signed-out"
        fallback={
          <>
            <Link href="/chat" className="btn">
              Open chat →
            </Link>
          </>
        }
      >
        <Link href="/sign-in" className="btn">
          Sign in to get started
        </Link>
      </Show>
    </main>
  );
}