"use client";

import type { ToolPartLike } from "./chat-utils";

export function ToolCallChip({ part }: { part: ToolPartLike }) {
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
