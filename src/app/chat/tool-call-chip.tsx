"use client";

import type { ToolPartLike } from "./chat-utils";
import { describeToolCall } from "./tool-labels";

const STATUS_GLYPH = { running: "•", done: "✓", error: "!" } as const;

// Shows agent tool activity in plain language ("Found card suggestions ·
// 'ramp' · 12 results"); the raw input/output JSON and RAG timing stay
// available behind the Details disclosure for power users and debugging.
export function ToolCallChip({ part }: { part: ToolPartLike }) {
  const d = describeToolCall(part);
  const rag = part.output?.ragTimingMs;

  return (
    <details className="tool-chip" data-state={d.state}>
      <summary>
        <span className="tool-chip-status" aria-hidden="true">
          {STATUS_GLYPH[d.state]}
        </span>
        <span className="tool-chip-label">{d.label}</span>
        {(d.subject || d.resultSummary) && (
          <span className="tool-chip-detail">
            {d.subject && <>“{d.subject}”</>}
            {d.subject && d.resultSummary && " · "}
            {d.resultSummary}
          </span>
        )}
      </summary>
      <div className="tool-chip-body">
        {part.state === "output-error" && part.errorText && (
          <div style={{ color: "var(--danger)" }}>{part.errorText}</div>
        )}
        {rag && (
          <div>
            Semantic search {(rag.total / 1000).toFixed(2)}s (embed {rag.embed}ms, vector {rag.vectorQuery}ms)
          </div>
        )}
        <div>
          Tool: <code>{part.type.replace(/^tool-/, "")}</code>
        </div>
        {part.input !== undefined && <pre aria-label="Tool input">{JSON.stringify(part.input, null, 2)}</pre>}
        {part.state === "output-available" && (
          <pre aria-label="Tool output">{JSON.stringify(part.output ?? {}, null, 2)}</pre>
        )}
      </div>
    </details>
  );
}
