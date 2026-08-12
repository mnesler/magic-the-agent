"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { UIMessage } from "ai";
import { CardNameSpan } from "@/components/card-name-span";
import { GoopCardGrid, type GoopCardResult } from "@/components/goop-card-grid";

const THREAD_KEY_PREFIX = "mta:thread:";
const GOOP_KEY_PREFIX = "mta:goop:";
const GOOP_COMMAND = /^\/goop(\s+(on|off))?$/i;

function getOrCreateThreadId(userId: string): string {
  if (typeof window === "undefined") return "server";
  const key = `${THREAD_KEY_PREFIX}${userId}`;
  const existing = window.localStorage.getItem(key);
  if (existing) return existing;
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  window.localStorage.setItem(key, id);
  return id;
}

export function Chat({
  userId,
  onDeckChange,
}: {
  userId: string;
  onDeckChange?: () => void;
}) {
  const [threadId, setThreadId] = useState<string>("server");
  const [goopMode, setGoopMode] = useState(false);
  const [goopBanner, setGoopBanner] = useState<string | null>(null);
  const [activeDeckId, setActiveDeckId] = useState<string | null>(null);
  const seenToolKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    setThreadId(getOrCreateThreadId(userId));
    const stored = window.localStorage.getItem(`${GOOP_KEY_PREFIX}${userId}`);
    setGoopMode(stored === "1");
  }, [userId]);

  useEffect(() => {
    fetch("/api/decks/active")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setActiveDeckId(data?.deck?.id ?? null))
      .catch(() => {});
  }, []);

  const { messages, sendMessage, status, error, stop } = useChat<UIMessage>({
    id: threadId,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      body: { threadId },
    }),
  });

  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showSlowBanner, setShowSlowBanner] = useState(false);
  const isStreaming = status === "submitted" || status === "streaming";
  const isThinking = status === "submitted";

  useEffect(() => {
    if (scrollRef.current) {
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

  // Refresh the deck panel when a proposal is created, and keep the active
  // deck id fresh for Goop Mode's quick-add buttons.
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

        if (type === "tool-proposeDeckChanges") {
          onDeckChange?.();
        }
        if (type === "tool-suggestCards") {
          fetch("/api/decks/active")
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => setActiveDeckId(data?.deck?.id ?? null))
            .catch(() => {});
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
      setInput("");
      return;
    }

    sendMessage({ text: trimmed }, { body: { goopMode } });
    setInput("");
  };

  const newThread = () => {
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.localStorage.setItem(`${THREAD_KEY_PREFIX}${userId}`, id);
    window.location.reload();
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
        <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          thread: {threadId.slice(0, 8)}…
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
          onClick={newThread}
          style={{
            background: "transparent",
            border: "1px solid var(--border)",
            color: "var(--text-muted)",
            padding: "0.25rem 0.5rem",
            borderRadius: "4px",
            fontSize: "0.7rem",
            cursor: "pointer",
          }}
        >
          new thread
        </button>
      </div>

      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "1.5rem",
          display: "flex",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
        {messages.length === 0 && <EmptyState onSubmit={submit} />}

        {messages.map((m) => (
          <MessageBubble
            key={m.id}
            message={m}
            activeDeckId={activeDeckId}
            onCardAdded={onDeckChange}
          />
        ))}

        {isThinking && (
          <div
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
            wait, hit Stop, or{" "}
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
              cancel
            </button>
            .
          </div>
        )}

        {error && (
          <div
            style={{
              background: "rgba(200, 50, 50, 0.1)",
              border: "1px solid rgba(200, 50, 50, 0.3)",
              borderRadius: "6px",
              padding: "0.75rem",
              color: "#ff8888",
              fontSize: "0.85rem",
            }}
          >
            Error: {error.message}
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
        style={{
          borderTop: "1px solid var(--border)",
          padding: "1rem",
          display: "flex",
          gap: "0.5rem",
          background: "var(--bg-elev)",
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={goopMode ? "Goop Mode is on — describe cards to see… (/goop off to exit)" : "Ask about your deck... (/goop for image-only mode)"}
          disabled={isStreaming}
          style={{
            flex: 1,
            background: "var(--bg-elev-2)",
            border: "1px solid var(--border)",
            color: "var(--text)",
            padding: "0.75rem 1rem",
            borderRadius: "6px",
            fontSize: "0.95rem",
            fontFamily: "inherit",
          }}
        />
        {isStreaming ? (
          <button
            type="button"
            onClick={() => stop()}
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
    </div>
  );
}

function EmptyState({ onSubmit }: { onSubmit: (text: string) => void }) {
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
        {[
          "What's in my deck?",
          "Give me a power assessment",
          "What does Sol Ring do?",
          "Suggest a cut for Cyclonic Rift",
        ].map((s) => (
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
  }
  return map;
}

function MessageBubble({
  message,
  activeDeckId,
  onCardAdded,
}: {
  message: UIMessage;
  activeDeckId: string | null;
  onCardAdded?: () => void;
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
  const otherToolParts = toolParts.filter((p: any) => p !== goopPart);

  // Hover-preview images resolve from this message's own tool results
  // (lookup-card/suggest-cards/propose-deck-changes already carry
  // name+imageUrl) rather than a fresh client-side DB lookup -- the real
  // card catalog is Postgres-backed and can't be queried synchronously
  // during a markdown render pass.
  const cardImages = buildCardImageMap(toolParts as any[]);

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
          deckId={activeDeckId}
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
              {textContent}
            </ReactMarkdown>
          )}
        </div>
      )}
    </div>
  );
}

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
