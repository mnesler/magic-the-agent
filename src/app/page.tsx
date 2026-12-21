import { Show } from "@clerk/nextjs";
import Link from "next/link";
import { buttonProps } from "@/components/ui/button";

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
            <Link href="/chat" {...buttonProps({ variant: "primary", size: "lg" })}>
              Open chat →
            </Link>
          </>
        }
      >
        <Link href="/sign-in" {...buttonProps({ variant: "primary", size: "lg" })}>
          Sign in to get started
        </Link>
      </Show>
    </main>
  );
}