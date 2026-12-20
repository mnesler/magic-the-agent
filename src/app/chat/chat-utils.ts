import type { UIMessage } from "ai";

export const THREAD_KEY_PREFIX = "mta:thread:";
export const GOOP_KEY_PREFIX = "mta:goop:";
export const GOOP_COMMAND = /^\/goop(\s+(on|off))?$/i;

// Budget for the trailing message window each send carries to the API (see
// prepareSendMessagesRequest in chat.tsx). A fixed message COUNT is not safe:
// one assistant message can hold several ~8k tool results (e.g. ministral
// retrying listDeckCards three times in a turn), so a handful of messages
// can exceed the route's 100k-char cap on their own. Budget by size
// instead, leaving generous headroom under the cap. Always keep at least 2
// messages so a regenerate carries both the assistant message being redone
// and the user message that prompted it.
export const SEND_TAIL_MAX_CHARS = 60_000;
export const SEND_TAIL_MIN_MESSAGES = 2;

// Tool results that mean the deck list or the active deck just changed
// server-side -- the sidebar and activeDeckId must refresh when one lands.
// proposeDeckChanges is deliberately NOT here: a proposal doesn't change
// the deck until the user approves it (DeckProposalCard fires the refresh
// then). suggestCards is here because Goop quick-adds POST against the
// active deck id, which must be fresh.
export const DECK_MUTATING_TOOL_PARTS = new Set([
  "tool-importDecklist",
  "tool-createDeck",
  "tool-switchDeck",
  "tool-deleteDeck",
  "tool-renameDeck",
  "tool-suggestCards",
]);

export interface RagTimingMs {
  total: number;
  embed: number;
  vectorQuery: number;
}

export interface ToolOutputRecord {
  goopModeActive?: boolean;
  deckId?: string;
  message?: string;
  results?: unknown[];
  commanders?: unknown[];
  cards?: unknown[];
  adds?: unknown[];
  removes?: unknown[];
  cardImages?: unknown[];
  ragTimingMs?: RagTimingMs;
  [key: string]: unknown;
}

export interface ToolPartLike {
  type: `tool-${string}`;
  toolCallId?: string;
  state?: string;
  input?: unknown;
  output?: ToolOutputRecord;
  errorText?: string;
}

export interface TextPartLike {
  type: "text";
  text: string;
}

export function isTextPart(part: unknown): part is TextPartLike {
  return (
    typeof part === "object" &&
    part !== null &&
    (part as { type?: unknown }).type === "text" &&
    typeof (part as { text?: unknown }).text === "string"
  );
}

export function isToolPart(part: unknown): part is ToolPartLike {
  if (typeof part !== "object" || part === null) return false;
  const type = (part as { type?: unknown }).type;
  return typeof type === "string" && type.startsWith("tool-");
}

export function extractTextContent(parts: readonly unknown[] | undefined): string {
  if (!parts) return "";
  const chunks: string[] = [];
  for (const part of parts) {
    if (isTextPart(part)) chunks.push(part.text);
  }
  return chunks.join("\n");
}

export function extractToolParts(parts: readonly unknown[] | undefined): ToolPartLike[] {
  if (!parts) return [];
  const result: ToolPartLike[] = [];
  for (const part of parts) {
    if (isToolPart(part)) result.push(part);
  }
  return result;
}

export function sendTail(
  messages: UIMessage[],
  maxChars = SEND_TAIL_MAX_CHARS,
  minMessages = SEND_TAIL_MIN_MESSAGES,
): UIMessage[] {
  const tail: UIMessage[] = [];
  let total = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const size = JSON.stringify(messages[i]).length;
    if (tail.length >= minMessages && total + size > maxChars) break;
    tail.unshift(messages[i]);
    total += size;
  }
  return tail;
}

export function generateThreadId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function getOrCreateThreadId(userId: string): string {
  if (typeof window === "undefined") return "server";
  const key = `${THREAD_KEY_PREFIX}${userId}`;
  const existing = window.localStorage.getItem(key);
  if (existing) return existing;
  const id = generateThreadId();
  window.localStorage.setItem(key, id);
  return id;
}

// Tool parts already present in replayed history must not re-trigger the
// deck-state refresh watcher -- they describe mutations that happened in a
// past session, not just now.
export function seedSeenToolKeys(messages: UIMessage[]): Set<string> {
  const keys = new Set<string>();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const part of extractToolParts(m.parts)) {
      keys.add(part.toolCallId ?? `${m.id}-${part.type}`);
    }
  }
  return keys;
}

export function buildCardImageMap(toolParts: ToolPartLike[]): Map<string, string> {
  const map = new Map<string, string>();
  const addFrom = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      if (
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as { name?: unknown }).name === "string" &&
        typeof (entry as { imageUrl?: unknown }).imageUrl === "string" &&
        (entry as { name: string }).name &&
        (entry as { imageUrl: string }).imageUrl
      ) {
        map.set(
          (entry as { name: string }).name.toLowerCase(),
          (entry as { imageUrl: string }).imageUrl,
        );
      }
    }
  };
  for (const part of toolParts) {
    if (part.state !== "output-available" || !part.output) continue;
    addFrom(part.output.results);
    addFrom(part.output.commanders);
    addFrom(part.output.cards);
    addFrom(part.output.adds);
    addFrom(part.output.removes);
    // Generic {name, imageUrl}[] escape hatch for tools whose main payload
    // shape doesn't carry per-card images (find-combos' missing-combo-piece,
    // analyze-deck's near-complete combos) but still name a specific card
    // not otherwise covered by the deck-wide snapshot.
    addFrom(part.output.cardImages);
  }
  return map;
}
