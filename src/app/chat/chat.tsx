"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { UIMessage } from "ai";

const THREAD_KEY_PREFIX = "mta:thread:";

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

export function Chat({ userId }: { userId: string }) {
  const [threadId, setThreadId] = useState<string>("server");

  useEffect(() => {
    setThreadId(getOrCreateThreadId(userId));
  }, [userId]);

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

  const submit = (text: string) => {
    if (!text.trim()) return;
    sendMessage({ text });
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
        <span>thread: {threadId.slice(0, 8)}…</span>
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
          <MessageBubble key={m.id} message={m} />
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
          placeholder="Ask about your deck..."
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
        look up a specific card. Tool calls (card lookup, deck analysis) appear
        inline as the agent works.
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

function MessageBubble({ message }: { message: UIMessage }) {
  const isUser = message.role === "user";
  const textContent = message.parts
    ?.filter((p: any) => p.type === "text")
    .map((p: any) => p.text)
    .join("\n");

  const toolParts = (message.parts ?? []).filter((p: any) =>
    p.type?.startsWith("tool-"),
  );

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

      {toolParts.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.25rem",
            marginBottom: "0.5rem",
            width: "100%",
          }}
        >
          {toolParts.map((part: any, i: number) => (
            <ToolCallChip key={i} part={part} />
          ))}
        </div>
      )}

      {textContent && (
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
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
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
    case "output-available":
      bg = "rgba(34, 139, 34, 0.08)";
      border = "rgba(34, 139, 34, 0.3)";
      indicator = "✓";
      label = `${toolName}(${argsPreview}) ${indicator}`;
      break;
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