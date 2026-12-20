"use client";

import { useState } from "react";

// Isolated in its own component so keystrokes only re-render this small
// form, not the entire message list above it -- previously `input` lived
// in `Chat` itself, so every keystroke re-rendered every message bubble
// (including re-parsing markdown for messages that hadn't changed).
export function ChatInputForm({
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
        aria-label="Chat message"
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            trySubmit();
          }
        }}
        placeholder={
          goopMode
            ? "Goop Mode is on — describe cards to see… (/goop off or toggle above to exit)"
            : "Ask about your deck, or paste a decklist to import... (Shift+Enter for a new line)"
        }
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
            color: "var(--accent-ink)",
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
