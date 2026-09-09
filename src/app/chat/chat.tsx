"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { UIMessage } from "ai";
import { CardNameSpan } from "@/components/card-name-span";
import { GoopCardGrid, type GoopCardResult } from "@/components/goop-card-grid";
import { DeckProposalCard, type DeckProposalOutput } from "@/components/deck-proposal-card";
import { autoLinkCardNames } from "@/lib/text/auto-link-cards";

const THREAD_KEY_PREFIX = "mta:thread:";
const GOOP_KEY_PREFIX = "mta:goop:";
// Budget for the trailing message window each send carries to the API (see
// prepareSendMessagesRequest below). A fixed message COUNT is not safe:
// one assistant message can hold several ~8k tool results (e.g. ministral
// retrying listDeckCards three times in a turn), so a handful of messages
// can exceed the route's 100k-char cap on their own. Budget by size
// instead, leaving generous headroom under the cap. Always keep at least 2
// messages so a regenerate carries both the assistant message being redone
// and the user message that prompted it.
const SEND_TAIL_MAX_CHARS = 60_000;
const SEND_TAIL_MIN_MESSAGES = 2;

function sendTail(messages: UIMessage[]): UIMessage[] {
  const tail: UIMessage[] = [];
  let total = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const size = JSON.stringify(messages[i]).length;
    if (tail.length >= SEND_TAIL_MIN_MESSAGES && total + size > SEND_TAIL_MAX_CHARS) break;
    tail.unshift(messages[i]);
    total += size;
  }
  return tail;
}
const GOOP_COMMAND = /^\/goop(\s+(on|off))?$/i;

function generateThreadId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getOrCreateThreadId(userId: string): string {
  if (typeof window === "undefined") return "server";
  const key = `${THREAD_KEY_PREFIX}${userId}`;
  const existing = window.localStorage.getItem(key);
  if (existing) return existing;
  const id = generateThreadId();
  window.localStorage.setItem(key, id);
  return id;
}

// Tool results that mean the deck list or the active deck just changed
// server-side -- the sidebar and activeDeckId must refresh when one lands.
// proposeDeckChanges is deliberately NOT here: a proposal doesn't change
// the deck until the user approves it (DeckProposalCard fires the refresh
// then). suggestCards is here because Goop quick-adds POST against the
// active deck id, which must be fresh.
const DECK_MUTATING_TOOL_PARTS = new Set([
  "tool-importDecklist",
  "tool-createDeck",
  "tool-switchDeck",
  "tool-deleteDeck",
  "tool-renameDeck",
  "tool-suggestCards",
]);

// Tool parts already present in replayed history must not re-trigger the
// deck-state refresh watcher -- they describe mutations that happened in a
// past session, not just now.
function seedSeenToolKeys(messages: UIMessage[]): Set<string> {
  const keys = new Set<string>();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const part of (m.parts ?? []) as any[]) {
      if (typeof part?.type === "string" && part.type.startsWith("tool-")) {
        keys.add(part.toolCallId ?? `${m.id}-${part.type}`);
      }
    }
  }
  return keys;
}

export function Chat({
  userId,
  activeDeckId,
  onDeckChange,
}: {
  userId: string;
  activeDeckId: string | null;
  onDeckChange?: () => void;
}) {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [initialMessages, setInitialMessages] = useState<UIMessage[] | null>(null);

  useEffect(() => {
    setThreadId(getOrCreateThreadId(userId));
  }, [userId]);

  // Thread switching without a page reload: persist the choice, drop the
  // loaded history, and let the effect below refetch. ChatSession is keyed
  // by threadId, so useChat state resets cleanly per thread.
  const switchThread = useCallback(
    (id: string) => {
      window.localStorage.setItem(`${THREAD_KEY_PREFIX}${userId}`, id);
      setInitialMessages(null);
      setThreadId(id);
    },
    [userId],
  );
  const newThread = useCallback(() => switchThread(generateThreadId()), [switchThread]);

  // The agent's memory of this thread survives a page reload (Mastra
  // Memory, keyed by the localStorage thread id) -- so the visible chat
  // must too. Load the history before mounting useChat; a failure just
  // starts the view empty rather than blocking chat.
  useEffect(() => {
    if (!threadId) return;
    let cancelled = false;
    fetch(`/api/chat/history?threadId=${encodeURIComponent(threadId)}`)
      .then((r) => (r.ok ? r.json() : { messages: [] }))
      .then((data) => {
        if (!cancelled) setInitialMessages((data?.messages ?? []) as UIMessage[]);
      })
      .catch(() => {
        if (!cancelled) setInitialMessages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [threadId]);

  if (!threadId || initialMessages === null) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          height: "100%",
          color: "var(--text-muted)",
          fontSize: "0.85rem",
          background: "var(--bg)",
        }}
      >
        Loading conversation…
      </div>
    );
  }

  return (
    <ChatSession
      key={threadId}
      userId={userId}
      threadId={threadId}
      initialMessages={initialMessages}
      activeDeckId={activeDeckId}
      onDeckChange={onDeckChange}
      onSwitchThread={switchThread}
      onNewThread={newThread}
    />
  );
}

function ChatSession({
  userId,
  threadId,
  initialMessages,
  activeDeckId,
  onDeckChange,
  onSwitchThread,
  onNewThread,
}: {
  userId: string;
  threadId: string;
  initialMessages: UIMessage[];
  activeDeckId: string | null;
  onDeckChange?: () => void;
  onSwitchThread: (id: string) => void;
  onNewThread: () => void;
}) {
  const [goopMode, setGoopMode] = useState(
    () =>
      typeof window !== "undefined" &&
      window.localStorage.getItem(`${GOOP_KEY_PREFIX}${userId}`) === "1",
  );
  const [goopBanner, setGoopBanner] = useState<string | null>(null);
  const seenToolKeys = useRef<Set<string>>(seedSeenToolKeys(initialMessages));

  // Deck-wide name -> imageUrl snapshot, independent of any single
  // message's tool results -- lets CardNameSpan hover fire for a card the
  // model mentions from its own knowledge of the loaded deck (e.g. "your
  // curve is heavy because of X and Y"), not just cards a tool call in
  // that same turn happened to return. Refetched on deck switch
  // (activeDeckId change) and after any card-added event (quick-add,
  // proposal approval) via the wrapped onCardAdded below.
  const [deckCardImages, setDeckCardImages] = useState<Map<string, string>>(new Map());
  const refreshDeckCardImages = useCallback(async () => {
    try {
      const res = await fetch("/api/decks/active");
      if (!res.ok) return;
      const data = await res.json();
      const deck = data?.deck;
      if (!deck) {
        setDeckCardImages(new Map());
        return;
      }
      const map = new Map<string, string>();
      for (const c of deck.commanders ?? []) {
        if (c?.name && c?.imageUrl) map.set(String(c.name).toLowerCase(), c.imageUrl);
      }
      for (const entry of deck.cards ?? []) {
        const c = entry?.card;
        if (c?.name && c?.imageUrl) map.set(String(c.name).toLowerCase(), c.imageUrl);
      }
      setDeckCardImages(map);
    } catch {
      // keep the last known snapshot
    }
  }, []);

  useEffect(() => {
    refreshDeckCardImages();
  }, [activeDeckId, refreshDeckCardImages]);

  const onCardAdded = useCallback(() => {
    onDeckChange?.();
    refreshDeckCardImages();
  }, [onDeckChange, refreshDeckCardImages]);

  const { messages, sendMessage, status, error, stop, regenerate } = useChat<UIMessage>({
    id: threadId,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      body: { threadId },
      // The server rebuilds conversation context from Mastra Memory (last
      // 20 thread messages, merged with input by message id), so resending
      // the entire client-side history is redundant -- and in a long
      // thread the accumulated tool-result parts (Goop grids, proposal
      // diffs, deck lists) eventually push the payload past the API
      // route's 100k-char cap, 413-ing every subsequent send. Send only a
      // size-budgeted trailing window (sendTail above): it always contains
      // the new user message, the assistant message a regenerate targets,
      // and as much recent context as fits the budget. Returning a body
      // from this hook replaces the default wholesale, so
      // id/trigger/messageId must be re-included manually.
      prepareSendMessagesRequest: ({ id, messages, body, trigger, messageId }) => ({
        body: {
          ...body,
          id,
          messages: sendTail(messages),
          trigger,
          messageId,
        },
      }),
    }),
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const [showSlowBanner, setShowSlowBanner] = useState(false);
  const isStreaming = status === "submitted" || status === "streaming";
  const isThinking = status === "submitted";

  // Auto-follow the stream only while the user is already near the bottom
  // -- otherwise every streamed token yanks the view back down, making it
  // impossible to scroll up and read earlier messages mid-reply.
  const stickToBottomRef = useRef(true);
  const NEAR_BOTTOM_PX = 80;

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < NEAR_BOTTOM_PX;
  };

  useEffect(() => {
    if (scrollRef.current && stickToBottomRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    if (status === "submitted" || status === "streaming") {
      const t = setTimeout(() => setShowSlowBanner(true), 8000);
      return () => clearTimeout(t);
    }
    setShowSlowBanner(false);
  }, [status]);

  // Watch streaming tool results: when the agent mutates deck state
  // server-side (import/create/switch/delete/rename), refresh the sidebar
  // and the active deck id via the parent's refreshDeckState.
  useEffect(() => {
    for (const m of messages) {
      if (m.role !== "assistant") continue;
      for (const part of (m.parts ?? []) as any[]) {
        const type = part?.type;
        if (typeof type !== "string" || !type.startsWith("tool-")) continue;
        if (part.state !== "output-available") continue;
        const key = part.toolCallId ?? `${m.id}-${type}`;
        if (seenToolKeys.current.has(key)) continue;
        seenToolKeys.current.add(key);

        if (DECK_MUTATING_TOOL_PARTS.has(type)) {
          onDeckChange?.();
        }
      }
    }
  }, [messages, onDeckChange]);

  const setGoop = (value: boolean) => {
    setGoopMode(value);
    window.localStorage.setItem(`${GOOP_KEY_PREFIX}${userId}`, value ? "1" : "0");
    setGoopBanner(`Goop Mode: ${value ? "ON" : "OFF"}`);
    setTimeout(() => setGoopBanner(null), 2000);
  };

  const submit = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    const goopCommand = trimmed.match(GOOP_COMMAND);
    if (goopCommand) {
      const explicit = goopCommand[2]?.toLowerCase();
      setGoop(explicit === "off" ? false : explicit === "on" ? true : !goopMode);
      return;
    }

    // Sending a message is an explicit user action -- always snap to it,
    // even if the user had scrolled up to read earlier history.
    stickToBottomRef.current = true;
    sendMessage({ text: trimmed }, { body: { goopMode } });
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: "var(--bg)",
      }}
    >
      <div
        style={{
          padding: "0.5rem 1rem",
          borderBottom: "1px solid var(--border)",
          background: "var(--bg-elev)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: "0.75rem",
          color: "var(--text-muted)",
          fontFamily: "monospace",
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0, flex: 1 }}>
          <ThreadSwitcher
            currentThreadId={threadId}
            // Refetch the list when a reply finishes -- the current thread
            // is only created server-side on its first message, and its
            // title/updatedAt change as the conversation moves.
            refreshTick={messages.length}
            onSwitch={onSwitchThread}
          />
          {goopMode && (
            <span
              style={{
                color: "var(--mana-g)",
                border: "1px solid var(--mana-g)",
                borderRadius: "4px",
                padding: "0.05rem 0.4rem",
                fontSize: "0.7rem",
              }}
            >
              GOOP
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={onNewThread}
          style={{
            background: "transparent",
            border: "1px solid var(--border)",
            color: "var(--text-muted)",
            padding: "0.25rem 0.5rem",
            borderRadius: "4px",
            fontSize: "0.7rem",
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          new thread
        </button>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "1.5rem",
          display: "flex",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
        {messages.length === 0 && <EmptyState hasDeck={activeDeckId !== null} onSubmit={submit} />}

        {messages.map((m) => (
          <MessageBubble
            key={m.id}
            message={m}
            activeDeckId={activeDeckId}
            onCardAdded={onCardAdded}
            deckCardImages={deckCardImages}
          />
        ))}

        {isThinking && (
          <div
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              color: "var(--text-muted)",
              fontSize: "0.85rem",
              fontStyle: "italic",
              alignSelf: "flex-start",
              padding: "0.25rem 0.5rem",
            }}
          >
            <span
              style={{
                display: "inline-block",
                width: "8px",
                height: "8px",
                borderRadius: "50%",
                background: "var(--accent-bright)",
                animation: "mtaPulse 1.2s ease-in-out infinite",
              }}
            />
            Deck Agent is planning…
          </div>
        )}

        {goopBanner && (
          <div
            role="status"
            style={{
              background: "rgba(46, 160, 67, 0.1)",
              border: "1px solid rgba(46, 160, 67, 0.3)",
              borderRadius: "6px",
              padding: "0.5rem 0.75rem",
              color: "var(--mana-g)",
              fontSize: "0.8rem",
              alignSelf: "center",
              fontFamily: "monospace",
            }}
          >
            {goopBanner}
          </div>
        )}

        {showSlowBanner && (
          <div
            role="status"
            style={{
              background: "rgba(184, 134, 11, 0.08)",
              border: "1px solid rgba(184, 134, 11, 0.3)",
              borderRadius: "6px",
              padding: "0.5rem 0.75rem",
              color: "var(--text-muted)",
              fontSize: "0.8rem",
              alignSelf: "flex-start",
            }}
          >
            Still working — the model is taking longer than usual. You can
            keep waiting, or{" "}
            <button
              type="button"
              onClick={() => stop()}
              style={{
                background: "transparent",
                border: "none",
                color: "var(--accent-bright)",
                cursor: "pointer",
                padding: 0,
                textDecoration: "underline",
                fontSize: "inherit",
              }}
            >
              stop the response
            </button>
            .
          </div>
        )}

        {error && (
          <div
            role="alert"
            style={{
              background: "rgba(200, 50, 50, 0.1)",
              border: "1px solid rgba(200, 50, 50, 0.3)",
              borderRadius: "6px",
              padding: "0.75rem",
              color: "#ff8888",
              fontSize: "0.85rem",
              display: "flex",
              alignItems: "center",
              gap: "0.75rem",
              flexWrap: "wrap",
            }}
          >
            <span>Something went wrong: {error.message}</span>
            <button
              type="button"
              onClick={() => regenerate()}
              style={{
                background: "transparent",
                border: "1px solid rgba(200, 50, 50, 0.5)",
                color: "#ff8888",
                borderRadius: "4px",
                padding: "0.25rem 0.6rem",
                fontSize: "0.8rem",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              Retry
            </button>
          </div>
        )}
      </div>

      <ChatInputForm goopMode={goopMode} isStreaming={isStreaming} onSubmit={submit} onStop={() => stop()} />
    </div>
  );
}

// Dropdown over the user's past conversations (titled server-side from
// each thread's first message). The thread being viewed may not exist
// server-side yet -- threads are only created on their first message -- so
// it gets a synthetic "New conversation" entry until then.
function ThreadSwitcher({
  currentThreadId,
  refreshTick,
  onSwitch,
}: {
  currentThreadId: string;
  refreshTick: number;
  onSwitch: (id: string) => void;
}) {
  const [threads, setThreads] = useState<{ id: string; title: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/chat/threads")
      .then((r) => (r.ok ? r.json() : { threads: [] }))
      .then((data) => {
        if (!cancelled) setThreads(data?.threads ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const known = threads.some((t) => t.id === currentThreadId);

  return (
    <select
      value={currentThreadId}
      onChange={(e) => {
        if (e.target.value !== currentThreadId) onSwitch(e.target.value);
      }}
      aria-label="Conversation"
      style={{
        maxWidth: 260,
        minWidth: 0,
        background: "var(--bg-elev-2)",
        color: "var(--text)",
        border: "1px solid var(--border)",
        borderRadius: "4px",
        padding: "0.2rem 0.35rem",
        fontSize: "0.75rem",
        fontFamily: "inherit",
        textOverflow: "ellipsis",
      }}
    >
      {!known && <option value={currentThreadId}>New conversation</option>}
      {threads.map((t) => (
        <option key={t.id} value={t.id}>
          {t.title.length > 48 ? `${t.title.slice(0, 48)}…` : t.title}
        </option>
      ))}
    </select>
  );
}

// Isolated in its own component so keystrokes only re-render this small
// form, not the entire message list above it -- previously `input` lived
// in `Chat` itself, so every keystroke re-rendered every message bubble
// (including re-parsing markdown for messages that hadn't changed).
function ChatInputForm({
  goopMode,
  isStreaming,
  onSubmit,
  onStop,
}: {
  goopMode: boolean;
  isStreaming: boolean;
  onSubmit: (text: string) => void;
  onStop: () => void;
}) {
  const [input, setInput] = useState("");

  // Sending is blocked while a reply streams, but typing is not -- and the
  // field is a textarea (Shift+Enter for newlines) so a pasted Moxfield/
  // Archidekt decklist keeps its line breaks instead of being flattened by
  // a single-line <input>, which would break import parsing entirely.
  const trySubmit = () => {
    if (isStreaming) return;
    onSubmit(input);
    setInput("");
  };

  const rows = Math.min(input.split("\n").length, 8);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        trySubmit();
      }}
      style={{
        borderTop: "1px solid var(--border)",
        padding: "1rem",
        display: "flex",
        gap: "0.5rem",
        alignItems: "flex-end",
        background: "var(--bg-elev)",
      }}
    >
      <textarea
        value={input}
        rows={rows}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            trySubmit();
          }
        }}
        placeholder={goopMode ? "Goop Mode is on — describe cards to see… (/goop off to exit)" : "Ask about your deck, or paste a decklist to import... (Shift+Enter for a new line)"}
        style={{
          flex: 1,
          background: "var(--bg-elev-2)",
          border: "1px solid var(--border)",
          color: "var(--text)",
          padding: "0.75rem 1rem",
          borderRadius: "6px",
          fontSize: "0.95rem",
          fontFamily: "inherit",
          lineHeight: 1.5,
          resize: "none",
        }}
      />
      {isStreaming ? (
        <button
          type="button"
          onClick={onStop}
          style={{
            background: "var(--bg-elev-2)",
            color: "var(--text)",
            border: "1px solid var(--border)",
            padding: "0.75rem 1.5rem",
            borderRadius: "6px",
            fontWeight: 600,
            fontSize: "0.95rem",
          }}
        >
          Stop
        </button>
      ) : (
        <button
          type="submit"
          disabled={!input.trim()}
          style={{
            background: "var(--accent)",
            color: "white",
            border: "none",
            padding: "0.75rem 1.5rem",
            borderRadius: "6px",
            fontWeight: 600,
            fontSize: "0.95rem",
            opacity: !input.trim() ? 0.5 : 1,
          }}
        >
          Send
        </button>
      )}
    </form>
  );
}

function EmptyState({ hasDeck, onSubmit }: { hasDeck: boolean; onSubmit: (text: string) => void }) {
  // A deckless user can't get a power assessment or a cut suggestion --
  // point them at creating/importing a deck instead of dead-end prompts.
  const suggestions = hasDeck
    ? [
        "What's in my deck?",
        "Give me a power assessment",
        "What does Sol Ring do?",
        "Suggest a cut for Cyclonic Rift",
      ]
    : [
        "Create a new deck for me",
        "What can you help me with?",
        "What does Sol Ring do?",
      ];
  return (
    <div
      style={{
        flex: 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        color: "var(--text-muted)",
        textAlign: "center",
        padding: "2rem",
      }}
    >
      <div
        style={{
          fontSize: "1.5rem",
          marginBottom: "0.5rem",
          color: "var(--text)",
        }}
      >
        Deck Assistant
      </div>
      <div style={{ maxWidth: 480, lineHeight: 1.6 }}>
        Ask about your loaded Commander deck, request a power assessment, or
        look up a specific card. Tool calls (card lookup, deck analysis)
        appear inline as the agent works. Type <code>/goop</code> for an
        image-only browsing mode.
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          marginTop: "1.5rem",
          justifyContent: "center",
        }}
      >
        {suggestions.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onSubmit(s)}
            style={{
              background: "var(--bg-elev)",
              border: "1px solid var(--border)",
              color: "var(--text)",
              padding: "0.5rem 0.75rem",
              borderRadius: "6px",
              fontSize: "0.85rem",
            }}
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function extractText(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(extractText).join("");
  return "";
}

function buildCardImageMap(toolParts: any[]): Map<string, string> {
  const map = new Map<string, string>();
  const addFrom = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      if (entry?.name && entry?.imageUrl) {
        map.set(String(entry.name).toLowerCase(), entry.imageUrl);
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

// Memoized so a streaming update to the newest message (a new `messages`
// array from useChat on every token) doesn't force every earlier, already-
// rendered bubble to re-run ReactMarkdown parsing -- only the bubble whose
// `message` object actually changed re-renders.
const MessageBubble = memo(function MessageBubble({
  message,
  activeDeckId,
  onCardAdded,
  deckCardImages,
}: {
  message: UIMessage;
  activeDeckId: string | null;
  onCardAdded?: () => void;
  // name(lowercase) -> imageUrl for every card currently in the active
  // deck, refreshed on deck switch/approve/quick-add (see ChatSession).
  // Covers hover for cards the model mentions from its own knowledge of
  // the loaded deck, with no fresh tool call in this message to source an
  // image from.
  deckCardImages?: Map<string, string>;
}) {
  const isUser = message.role === "user";
  const textContent = message.parts
    ?.filter((p: any) => p.type === "text")
    .map((p: any) => p.text)
    .join("\n");

  const toolParts = (message.parts ?? []).filter((p: any) =>
    p.type?.startsWith("tool-"),
  );

  // goopModeActive is set server-side from the real per-request Goop Mode
  // flag (see suggest-cards.ts) -- gating on it here, not just on the
  // tool's presence, means a stray suggest-cards call made while Goop Mode
  // was off can't lock this reply into rendering as an image grid.
  const goopPart = toolParts.find(
    (p: any) =>
      p.type === "tool-suggestCards" &&
      p.state === "output-available" &&
      p.output?.goopModeActive === true,
  ) as any;
  // The LAST propose call wins: proposeChanges supersedes any earlier
  // pending proposal for the deck, so if the model retried the tool within
  // one turn, only the final proposal is still approvable -- rendering an
  // earlier one would show an Approve button that 409s when clicked.
  // fill-deck creates a proposal through the same service path, so its
  // result renders (and supersedes) identically.
  const proposalParts = toolParts.filter(
    (p: any) =>
      (p.type === "tool-proposeDeckChanges" || p.type === "tool-fillDeck") &&
      p.state === "output-available",
  );
  const proposalPart = (proposalParts[proposalParts.length - 1] ?? null) as any;
  const otherToolParts = toolParts.filter(
    (p: any) => p !== goopPart && !proposalParts.includes(p),
  );

  // Hover-preview images resolve from this message's own tool results
  // (lookup-card/suggest-cards/propose-deck-changes already carry
  // name+imageUrl) rather than a fresh client-side DB lookup -- the real
  // card catalog is Postgres-backed and can't be queried synchronously
  // during a markdown render pass.
  // Per-message tool results win over the deck-wide snapshot: a
  // just-suggested card's tool-carried image is definitely current, while
  // the deck snapshot could be a render behind a same-turn approval.
  const cardImages = new Map(deckCardImages);
  for (const [name, url] of buildCardImageMap(toolParts as any[])) {
    cardImages.set(name, url);
  }

  // Deterministically bold (and thus hover-enable) every mention of a
  // known card name, regardless of whether the model itself bolded it.
  const linkedText = isUser || !textContent
    ? textContent
    : autoLinkCardNames(textContent, cardImages.keys());

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: isUser ? "flex-end" : "flex-start",
        maxWidth: "85%",
        alignSelf: isUser ? "flex-end" : "flex-start",
      }}
    >
      <div
        style={{
          fontSize: "0.7rem",
          color: "var(--text-muted)",
          marginBottom: "0.25rem",
          textTransform: "uppercase",
          letterSpacing: "0.05em",
        }}
      >
        {isUser ? "You" : "Deck Agent"}
      </div>

      {otherToolParts.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.25rem",
            marginBottom: "0.5rem",
            width: "100%",
          }}
        >
          {otherToolParts.map((part: any, i: number) => (
            <ToolCallChip key={i} part={part} />
          ))}
        </div>
      )}

      {goopPart && (
        <GoopCardGrid
          results={(goopPart.output?.results ?? []) as GoopCardResult[]}
          // Pin quick-adds to the deck the suggestions were generated for --
          // falling back to the active deck only for pre-deckId history.
          deckId={(goopPart.output?.deckId as string | undefined) ?? activeDeckId}
          message={goopPart.output?.message as string | undefined}
          onAdded={onCardAdded}
        />
      )}

      {textContent && !goopPart && (
        <div
          style={{
            background: isUser ? "var(--accent)" : "var(--bg-elev)",
            color: isUser ? "white" : "var(--text)",
            padding: "0.75rem 1rem",
            borderRadius: "8px",
            border: isUser ? "none" : "1px solid var(--border)",
            fontSize: "0.95rem",
            lineHeight: 1.6,
          }}
        >
          {isUser ? (
            textContent
          ) : (
            <div className="chat-markdown">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                strong: (props) => (
                  <CardNameSpan
                    imageUrl={cardImages.get(extractText(props.children).toLowerCase())}
                  >
                    {props.children}
                  </CardNameSpan>
                ),
              }}
            >
              {linkedText}
            </ReactMarkdown>
            </div>
          )}
        </div>
      )}

      {proposalPart && (
        <DeckProposalCard
          output={proposalPart.output as DeckProposalOutput}
          activeDeckId={activeDeckId}
          onApproved={onCardAdded}
        />
      )}
    </div>
  );
});

function ToolCallChip({ part }: { part: any }) {
  const toolName = part.type?.replace("tool-", "") ?? "tool";
  const args = part.input ? JSON.stringify(part.input) : "";
  const argsPreview = args.length > 60 ? `${args.slice(0, 60)}...` : args;

  let bg = "rgba(184, 134, 11, 0.08)";
  let border = "rgba(184, 134, 11, 0.25)";
  let indicator = "…";
  let label: string;

  switch (part.state) {
    case "input-streaming":
      bg = "rgba(184, 134, 11, 0.08)";
      border = "rgba(184, 134, 11, 0.25)";
      indicator = "⋯ streaming";
      label = `${toolName}(${argsPreview || "…"}) ${indicator}`;
      break;
    case "input-available":
      bg = "rgba(184, 134, 11, 0.08)";
      border = "rgba(184, 134, 11, 0.25)";
      indicator = "⏳ running";
      label = `${toolName}(${argsPreview}) ${indicator}`;
      break;
    case "output-available": {
      bg = "rgba(34, 139, 34, 0.08)";
      border = "rgba(34, 139, 34, 0.3)";
      indicator = "✓";
      // Surface the RAG round-trip breakdown (embedding call + vector
      // query, in ms) right in the always-visible summary, not just in
      // the collapsed JSON below -- this is the only tool that actually
      // leaves the app's own Postgres for a semantic search.
      const rag = part.output?.ragTimingMs;
      const ragBadge = rag
        ? ` · RAG ${(rag.total / 1000).toFixed(2)}s (embed ${rag.embed}ms, vector ${rag.vectorQuery}ms)`
        : "";
      label = `${toolName}(${argsPreview}) ${indicator}${ragBadge}`;
      break;
    }
    case "output-error":
      bg = "rgba(200, 50, 50, 0.1)";
      border = "rgba(200, 50, 50, 0.35)";
      indicator = "✗ error";
      label = `${toolName}(${argsPreview}) ${indicator}`;
      break;
    default:
      label = `${toolName}(${argsPreview}) ${indicator}`;
  }

  return (
    <details
      style={{
        background: bg,
        border: `1px solid ${border}`,
        borderRadius: "6px",
        padding: "0.4rem 0.6rem",
        fontSize: "0.8rem",
        color: "var(--text-muted)",
      }}
    >
      <summary style={{ cursor: "pointer", fontFamily: "monospace" }}>
        🔧 {label}
      </summary>
      <div
        style={{
          marginTop: "0.5rem",
          paddingTop: "0.5rem",
          borderTop: "1px solid rgba(255, 255, 255, 0.1)",
          fontFamily: "monospace",
          fontSize: "0.75rem",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {part.state === "output-error" ? (
          <span style={{ color: "#ff8888" }}>{part.errorText}</span>
        ) : (
          JSON.stringify(part.output ?? {}, null, 2)
        )}
      </div>
    </details>
  );
}
