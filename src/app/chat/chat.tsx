"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DeckDetail } from "@/lib/decks/types";
import {
  DECK_MUTATING_TOOL_PARTS,
  GOOP_COMMAND,
  GOOP_KEY_PREFIX,
  THREAD_KEY_PREFIX,
  generateThreadId,
  getOrCreateThreadId,
  extractToolParts,
  seedSeenToolKeys,
  sendTail,
} from "./chat-utils";
import { ThreadSwitcher } from "./thread-switcher";
import { ChatInputForm } from "./chat-input-form";
import { EmptyState } from "./chat-empty-state";
import { MessageBubble } from "./message-bubble";

export function Chat({
  userId,
  activeDeck,
  onDeckChange,
}: {
  userId: string;
  activeDeck: DeckDetail | null;
  onDeckChange?: (updatedDeck?: DeckDetail) => void;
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
    const controller = new AbortController();
    fetch(`/api/chat/history?threadId=${encodeURIComponent(threadId)}`, {
      signal: controller.signal,
    })
      .then((r) => (r.ok ? r.json() : { messages: [] }))
      .then((data) => {
        if (!controller.signal.aborted) {
          setInitialMessages((data?.messages ?? []) as UIMessage[]);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setInitialMessages([]);
      });
    return () => {
      controller.abort();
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
      activeDeck={activeDeck}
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
  activeDeck,
  onDeckChange,
  onSwitchThread,
  onNewThread,
}: {
  userId: string;
  threadId: string;
  initialMessages: UIMessage[];
  activeDeck: DeckDetail | null;
  onDeckChange?: (updatedDeck?: DeckDetail) => void;
  onSwitchThread: (id: string) => void;
  onNewThread: () => void;
}) {
  const [goopMode, setGoopMode] = useState(
    () =>
      typeof window !== "undefined" &&
      window.localStorage.getItem(`${GOOP_KEY_PREFIX}${userId}`) === "1",
  );
  const [goopBanner, setGoopBanner] = useState<string | null>(null);
  const goopBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenToolKeys = useRef<Set<string>>(seedSeenToolKeys(initialMessages));

  useEffect(() => {
    return () => {
      if (goopBannerTimerRef.current) clearTimeout(goopBannerTimerRef.current);
    };
  }, []);

  const activeDeckId = activeDeck?.id ?? null;

  // Derived synchronously from the lifted activeDeck snapshot (shared with
  // DeckPanel via ChatLayout) -- eliminates a redundant /api/decks/active
  // request on every deck switch or card edit.
  const deckCardImages = useMemo(() => {
    const map = new Map<string, string>();
    if (!activeDeck) return map;
    for (const c of activeDeck.commanders ?? []) {
      if (c?.name && c?.imageUrl) map.set(c.name.toLowerCase(), c.imageUrl);
    }
    for (const entry of activeDeck.cards ?? []) {
      const c = entry?.card;
      if (c?.name && c?.imageUrl) map.set(c.name.toLowerCase(), c.imageUrl);
    }
    return map;
  }, [activeDeck]);

  const onCardAdded = useCallback(
    (updatedDeck?: DeckDetail) => {
      onDeckChange?.(updatedDeck);
    },
    [onDeckChange],
  );

  // Memoize transport per threadId so streaming renders don't allocate a
  // brand-new DefaultChatTransport instance on every token chunk.
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: { threadId },
        // The server rebuilds conversation context from Mastra Memory (last
        // 20 thread messages, merged with input by message id), so resending
        // the entire client-side history is redundant -- and in a long
        // thread the accumulated tool-result parts (Goop grids, proposal
        // diffs, deck lists) eventually push the payload past the API
        // route's 100k-char cap, 413-ing every subsequent send. Send only a
        // size-budgeted trailing window (sendTail): it always contains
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
    [threadId],
  );

  const { messages, sendMessage, status, error, stop, regenerate } = useChat<UIMessage>({
    id: threadId,
    messages: initialMessages,
    transport,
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
      for (const part of extractToolParts(m.parts)) {
        if (part.state !== "output-available") continue;
        const key = part.toolCallId ?? `${m.id}-${part.type}`;
        if (seenToolKeys.current.has(key)) continue;
        seenToolKeys.current.add(key);

        if (DECK_MUTATING_TOOL_PARTS.has(part.type)) {
          onDeckChange?.();
        }
      }
    }
  }, [messages, onDeckChange]);

  const setGoop = (value: boolean) => {
    setGoopMode(value);
    window.localStorage.setItem(`${GOOP_KEY_PREFIX}${userId}`, value ? "1" : "0");
    setGoopBanner(`Goop Mode: ${value ? "ON" : "OFF"}`);
    if (goopBannerTimerRef.current) clearTimeout(goopBannerTimerRef.current);
    goopBannerTimerRef.current = setTimeout(() => setGoopBanner(null), 2000);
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
          gap: "0.5rem",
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
          <button
            type="button"
            aria-pressed={goopMode}
            onClick={() => setGoop(!goopMode)}
            title="Toggle Goop Mode (visual card-grid browsing; /goop also works)"
            style={{
              background: goopMode ? "rgba(74, 158, 107, 0.16)" : "transparent",
              color: goopMode ? "var(--mana-g)" : "var(--text-muted)",
              border: `1px solid ${goopMode ? "var(--mana-g)" : "var(--border)"}`,
              borderRadius: "999px",
              padding: "0.18rem 0.55rem",
              fontSize: "0.7rem",
              fontFamily: "inherit",
              fontWeight: goopMode ? 700 : 500,
              cursor: "pointer",
              flexShrink: 0,
              display: "inline-flex",
              alignItems: "center",
              gap: "0.3rem",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: "6px",
                height: "6px",
                borderRadius: "50%",
                background: goopMode ? "var(--mana-g)" : "var(--text-muted)",
              }}
            />
            {goopMode ? "GOOP ON" : "Goop"}
          </button>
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
              className="thinking-dot"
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
