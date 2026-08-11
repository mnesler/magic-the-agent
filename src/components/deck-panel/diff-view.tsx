"use client";

import { useState } from "react";
import { CardNameSpan } from "@/components/card-name-span";
import type { DeckChangeProposal } from "@/lib/decks/types";

export function DiffView({
  proposal,
  onApprove,
  onReject,
}: {
  proposal: DeckChangeProposal;
  onApprove: () => Promise<void>;
  onReject: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  const run = async (action: "approve" | "reject", fn: () => Promise<void>) => {
    setBusy(action);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      style={{
        border: "1px solid var(--border)",
        borderRadius: "8px",
        padding: "0.75rem",
        marginBottom: "1rem",
        background: "var(--bg-elev-2)",
      }}
    >
      <div
        style={{
          fontSize: "0.75rem",
          color: "var(--text-muted)",
          textTransform: "uppercase",
          marginBottom: "0.25rem",
        }}
      >
        Proposed Changes
      </div>
      {proposal.summary && (
        <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: "0.5rem" }}>
          {proposal.summary}
        </div>
      )}
      <div style={{ fontFamily: "monospace", fontSize: "0.85rem", marginBottom: "0.5rem" }}>
        {proposal.removes.map((r) => (
          <div
            key={`rm-${r.cardId}`}
            style={{
              background: "var(--diff-remove-bg)",
              border: "1px solid var(--diff-remove-border)",
              color: "var(--diff-remove-text)",
              borderRadius: "4px",
              padding: "0.2rem 0.4rem",
              marginBottom: "0.15rem",
            }}
          >
            <div>
              − <CardNameSpan imageUrl={r.imageUrl}>{r.name}</CardNameSpan>
            </div>
            {r.reason && (
              <div style={{ fontFamily: "inherit", fontSize: "0.75rem", opacity: 0.8, paddingLeft: "1rem" }}>
                {r.reason}
              </div>
            )}
          </div>
        ))}
        {proposal.adds.map((a) => (
          <div
            key={`add-${a.cardId}`}
            style={{
              background: "var(--diff-add-bg)",
              border: "1px solid var(--diff-add-border)",
              color: "var(--diff-add-text)",
              borderRadius: "4px",
              padding: "0.2rem 0.4rem",
              marginBottom: "0.15rem",
            }}
          >
            <div>
              + <CardNameSpan imageUrl={a.imageUrl}>{a.name}</CardNameSpan>
            </div>
            {a.reason && (
              <div style={{ fontFamily: "inherit", fontSize: "0.75rem", opacity: 0.8, paddingLeft: "1rem" }}>
                {a.reason}
              </div>
            )}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: "0.5rem" }}>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run("approve", onApprove)}
          style={{
            flex: 1,
            background: "var(--accent)",
            color: "white",
            border: "none",
            borderRadius: "6px",
            padding: "0.4rem",
            fontWeight: 600,
            fontSize: "0.8rem",
          }}
        >
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run("reject", onReject)}
          style={{
            flex: 1,
            background: "transparent",
            color: "var(--text-muted)",
            border: "1px solid var(--border)",
            borderRadius: "6px",
            padding: "0.4rem",
            fontWeight: 600,
            fontSize: "0.8rem",
          }}
        >
          {busy === "reject" ? "Rejecting…" : "Reject"}
        </button>
      </div>
    </div>
  );
}
