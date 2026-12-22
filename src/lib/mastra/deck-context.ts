import type { RequestContext } from "@mastra/core/request-context";
import { getActiveDeckReadOnly, getDeckDetail } from "@/lib/decks/deck-service";
import type { DeckDetail } from "@/lib/decks/types";

export type ChatRequestContext = {
  userId: string;
  goopMode: boolean;
  // The deck active at the moment this chat request was received -- see
  // getRequestDeck below for why every deck-scoped tool and the agent's
  // system prompt must read this instead of independently re-querying.
  activeDeckId: string | null;
  // The Mastra Memory thread this chat request belongs to -- lets tools
  // stamp proposals with the thread that created them.
  threadId: string | null;
  // Set by list-deck-cards after it serves a full listing, so an identical
  // repeat call in the same turn (small models retry tools) short-circuits
  // to a compact "already listed" result instead of re-emitting the whole
  // deck. Keyed by deck id: a mid-turn pinActiveDeck change (switch-deck,
  // import-decklist, ...) makes the next call list the new deck normally.
  listedDeckCardsForDeckId?: string | null;
  // Proposal id created by propose-deck-changes or fill-deck earlier in
  // THIS request. A second proposal-creating call in the same turn would
  // supersede it before the user ever saw an Approve button (observed:
  // small models retry the tool mid-turn and silently destroy batches), so
  // both tools refuse when this is already set.
  proposalCreatedThisTurn?: string | null;
};

export function getUserId(
  requestContext: RequestContext<ChatRequestContext> | undefined,
): string {
  return requestContext?.get("userId") ?? "anonymous";
}

export function getThreadId(
  requestContext: RequestContext<ChatRequestContext> | undefined,
): string | null {
  return requestContext?.get("threadId") ?? null;
}

// Re-pins the request's active deck after a tool changes it mid-turn
// (create-deck, switch-deck, delete-deck, import-decklist), so later steps
// in the same turn read the NEW deck. getRequestDeck has no per-request
// cache today -- it re-fetches on every call -- so this setter is the only
// thing that needs to change; if a cache is ever added, invalidate it here.
export function pinActiveDeck(
  requestContext: RequestContext<ChatRequestContext> | undefined,
  deckId: string | null,
): void {
  requestContext?.set("activeDeckId", deckId);
}

// A single chat request can span several LLM steps (a tool call, then a
// final answer), and the user is free to switch their active deck in the
// side panel while that response is still streaming -- nothing disables the
// deck switcher during a request. If every tool and the dynamic system
// prompt each independently asked deck-service "what's active right now,"
// a mid-flight switch could make one step's tool result describe deck A
// while a later step's system prompt describes deck B, producing a reply
// that self-contradicts about which deck it's even talking about (e.g.
// "your deck is currently empty... your last loaded deck was Atraxa" when
// Atraxa was in fact the deck active by the time the reply finished).
//
// The API route resolves the active deck exactly once per request and pins
// it onto the request context (see src/app/api/chat/route.ts). Every site
// that needs "the deck for this request" must read that pin via this
// helper instead of calling getActiveDeck directly, so one request is
// always internally consistent about which deck it's answering for, no
// matter what changes mid-stream.
export async function getRequestDeck(
  requestContext: RequestContext<ChatRequestContext> | undefined,
): Promise<DeckDetail | null> {
  const pinnedId = requestContext?.get("activeDeckId");
  if (pinnedId === undefined) {
    // Not pinned -- e.g. a call site outside the chat request flow. Fall
    // back to a live lookup rather than throwing.
    return getActiveDeckReadOnly(getUserId(requestContext));
  }
  return pinnedId === null ? null : getDeckDetail(pinnedId);
}
