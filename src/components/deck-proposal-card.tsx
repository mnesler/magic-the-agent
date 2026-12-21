"use client";

import { useEffect, useState } from "react";
import { CardNameSpan } from "@/components/card-name-span";
import type { DeckDetail } from "@/lib/decks/types";
import { Button } from "@/components/ui/button";
import { Alert, Badge } from "@/components/ui/alert";

export interface ProposalCardEntry {
  cardId: string;
  name: string;
  qty?: number;
  manaCost: string;
  type: string;
  imageUrl: string;
  reason?: string;
}

export interface DeckProposalOutput {
  hasDeck: boolean;
  deckId?: string;
  deckName?: string;
  proposalId?: string;
  summary?: string;
  message?: string;
  adds?: ProposalCardEntry[];
  removes?: ProposalCardEntry[];
  rejectedAdds?: { cardId: string; reason: string }[];
  rejectedRemoves?: { cardId: string; reason: string }[];
}

type ResolutionState = "checking" | "pending" | "approving" | "rejecting" | "approved" | "rejected" | "stale";

// Renders a propose-deck-changes tool result as a git-style diff inline in
// the chat stream, with its own Approve/Reject buttons -- this is the
// agent's "here's what I'd change, you decide" moment, so it lives right
// next to the reasoning that produced it rather than in a separate panel.
export function DeckProposalCard({
  output,
  activeDeckId,
  onApproved,
}: {
  output: DeckProposalOutput;
  activeDeckId: string | null;
  onApproved?: (updatedDeck?: DeckDetail) => void;
}) {
  const [state, setState] = useState<ResolutionState>(
    output.proposalId && (output.deckId ?? activeDeckId) ? "checking" : "pending",
  );
  const [justResolved, setJustResolved] = useState<"approved" | "rejected" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Approve/reject must target the deck the proposal was created FOR (now
  // carried in the tool output), not whichever deck happens to be active
  // when the user clicks -- the fallback only covers messages recorded
  // before deckId existed in the output.
  const deckId = output.deckId ?? activeDeckId;
  const proposalId = output.proposalId;
  const adds = output.adds ?? [];
  const removes = output.removes ?? [];
  const rejected = [...(output.rejectedAdds ?? []), ...(output.rejectedRemoves ?? [])];

  // On mount (including a page-reload replay of chat history), check
  // whether this proposal has already been resolved -- the tool result
  // frozen in the message only reflects the moment it was created.
  useEffect(() => {
    let cancelled = false;
    if (!proposalId || !deckId) return;
    fetch(`/api/decks/${deckId}/proposals/${proposalId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        const status = data?.proposal?.status;
        if (status === "approved") setState("approved");
        else if (status === "rejected") setState("rejected");
        else if (status === "superseded" || !data?.proposal) setState("stale");
        else setState("pending");
      })
      .catch(() => {
        if (!cancelled) setState("pending");
      });
    return () => {
      cancelled = true;
    };
  }, [proposalId, deckId]);

  if (!output.hasDeck) {
    return (
      <div style={{ color: "var(--text-muted)", fontSize: "0.85rem", padding: "0.5rem" }}>
        No deck loaded to propose changes against.
      </div>
    );
  }

  // hasDeck but no proposalId: every requested add/remove was rejected
  // (bad id, off-color, already in the deck), so nothing was created --
  // show why instead of rendering an empty, silently-inert Approve button.
  if (!proposalId) {
    return <Alert tone="error">{output.message ?? "Nothing could be proposed."}</Alert>;
  }

  const resolve = async (action: "approve" | "reject") => {
    if (!deckId) return;
    setState(action === "approve" ? "approving" : "rejecting");
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/decks/${deckId}/proposals/${proposalId}/${action}`, {
        method: "POST",
      });
      if (!res.ok) {
        const text = (await res.text()).slice(0, 300);
        // 409 (superseded) and 404 (proposal/deck gone) can never succeed
        // on retry -- retire the buttons instead of failing silently.
        if (res.status === 409 || res.status === 404) {
          setState("stale");
          setErrorMsg(text || "This proposal is no longer pending.");
        } else {
          setState("pending");
          setErrorMsg(text || `Could not ${action} (HTTP ${res.status}). Try again.`);
        }
        return;
      }
      const data =
        action === "approve"
          ? ((await res.json().catch(() => null)) as { deck?: DeckDetail } | null)
          : null;
      setState(action === "approve" ? "approved" : "rejected");
      setJustResolved(action === "approve" ? "approved" : "rejected");
      if (action === "approve") onApproved?.(data?.deck);
    } catch {
      setState("pending");
      setErrorMsg(`Network error — could not ${action}. Try again.`);
    }
  };

  const resolved = state === "approved" || state === "rejected" || state === "stale";
  const flashClass =
    justResolved === "approved" ? "proposal-card-approved" : justResolved === "rejected" ? "proposal-card-rejected" : "";

  return (
    <div
      className={`proposal-card-in ${flashClass}`}
      style={{
        border: "1px solid var(--border)",
        borderRadius: "8px",
        padding: "0.75rem",
        marginBottom: "0.5rem",
        background: "var(--bg-elev-2)",
        width: "100%",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "0.25rem",
        }}
      >
        <div
          style={{
            fontSize: "0.75rem",
            color: "var(--text-muted)",
            textTransform: "uppercase",
            letterSpacing: "0.03em",
          }}
        >
          Proposed Changes
        </div>
        {resolved && (
          <Badge tone={state === "approved" ? "success" : "neutral"}>
            {state === "approved" ? "✓ Approved" : state === "rejected" ? "✗ Rejected" : "Superseded"}
          </Badge>
        )}
      </div>

      {output.summary && (
        <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: "0.5rem" }}>
          {output.summary}
        </div>
      )}

      {output.deckId && activeDeckId && output.deckId !== activeDeckId && !resolved && (
        <Alert tone="warning" size="sm" style={{ display: "block", marginBottom: "0.5rem", color: "var(--warning)" }}>
          These changes target{" "}
          <strong>{output.deckName ?? "another deck"}</strong>, not the deck
          currently shown in the sidebar.
        </Alert>
      )}

      <div style={{ fontSize: "var(--fs-sm)", fontVariantNumeric: "tabular-nums", marginBottom: rejected.length ? "0.35rem" : "0.5rem" }}>
        {removes.map((r, i) => (
          <div
            key={`rm-${r.cardId}-${i}`}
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
              − {(r.qty ?? 1) > 1 ? `${r.qty}x ` : ""}
              <CardNameSpan imageUrl={r.imageUrl}>{r.name}</CardNameSpan>
            </div>
            {r.reason && (
              <div style={{ fontFamily: "inherit", fontSize: "0.75rem", opacity: 0.8, paddingLeft: "1rem" }}>
                {r.reason}
              </div>
            )}
          </div>
        ))}
        {adds.map((a, i) => (
          <div
            key={`add-${a.cardId}-${i}`}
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
              + {(a.qty ?? 1) > 1 ? `${a.qty}x ` : ""}
              <CardNameSpan imageUrl={a.imageUrl}>{a.name}</CardNameSpan>
            </div>
            {a.reason && (
              <div style={{ fontFamily: "inherit", fontSize: "0.75rem", opacity: 0.8, paddingLeft: "1rem" }}>
                {a.reason}
              </div>
            )}
          </div>
        ))}
      </div>

      {rejected.length > 0 && (
        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginBottom: "0.5rem" }}>
          Skipped: {rejected.map((r) => `${r.cardId} (${r.reason})`).join(", ")}
        </div>
      )}

      {errorMsg && (
        <Alert tone="error" size="sm" style={{ marginBottom: "0.5rem" }}>
          {errorMsg}
        </Alert>
      )}

      {state === "checking" ? (
        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Checking status…</div>
      ) : !resolved ? (
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <Button
            variant="primary"
            block
            disabled={state === "approving" || state === "rejecting"}
            onClick={() => resolve("approve")}
          >
            {state === "approving" ? "Approving…" : "Approve"}
          </Button>
          <Button
            variant="ghost"
            block
            disabled={state === "approving" || state === "rejecting"}
            onClick={() => resolve("reject")}
          >
            {state === "rejecting" ? "Rejecting…" : "Reject"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
