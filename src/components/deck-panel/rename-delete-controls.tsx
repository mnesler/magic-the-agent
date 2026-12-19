"use client";

import { useState } from "react";
import type { DeckDetail } from "@/lib/decks/types";

export function RenameDeleteControls({
  deck,
  onRenamed,
  onDeleted,
}: {
  deck: DeckDetail;
  onRenamed: () => void;
  onDeleted: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(deck.name);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const submitRename = async () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === deck.name) {
      setRenaming(false);
      setName(deck.name);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/decks/${deck.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (res.ok) onRenamed();
    } finally {
      setBusy(false);
      setRenaming(false);
    }
  };

  const submitDelete = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/decks/${deck.id}`, { method: "DELETE" });
      if (res.ok) onDeleted();
    } finally {
      setBusy(false);
      setConfirmingDelete(false);
    }
  };

  if (renaming) {
    const cancelRename = () => {
      setRenaming(false);
      setName(deck.name);
    };
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitRename();
        }}
        style={{ display: "flex", gap: "0.25rem", marginBottom: "0.5rem" }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") cancelRename();
          }}
          aria-label="Deck name"
          autoFocus
          style={{
            flex: 1,
            background: "var(--bg-elev-2)",
            border: "1px solid var(--border)",
            color: "var(--text)",
            borderRadius: "4px",
            padding: "0.25rem 0.4rem",
            fontSize: "0.85rem",
          }}
        />
        <button
          type="submit"
          disabled={busy}
          style={{
            background: "var(--accent)",
            color: "var(--accent-ink)",
            border: "none",
            borderRadius: "4px",
            padding: "0.25rem 0.5rem",
            fontSize: "0.75rem",
            fontWeight: 600,
          }}
        >
          Save
        </button>
        <button
          type="button"
          onClick={cancelRename}
          disabled={busy}
          style={{
            background: "transparent",
            color: "var(--text-muted)",
            border: "1px solid var(--border)",
            borderRadius: "4px",
            padding: "0.25rem 0.45rem",
            fontSize: "0.75rem",
          }}
        >
          Cancel
        </button>
      </form>
    );
  }

  if (confirmingDelete) {
    return (
      <div
        style={{
          display: "flex",
          gap: "0.4rem",
          alignItems: "center",
          marginBottom: "0.5rem",
          fontSize: "0.75rem",
          color: "var(--text-muted)",
        }}
      >
        Delete this deck?
        <button
          type="button"
          onClick={submitDelete}
          disabled={busy}
          style={{ background: "rgba(200,50,50,0.8)", color: "white", border: "none", borderRadius: "4px", padding: "0.2rem 0.5rem", fontSize: "0.75rem" }}
        >
          Yes
        </button>
        <button
          type="button"
          onClick={() => setConfirmingDelete(false)}
          style={{ background: "transparent", color: "var(--text-muted)", border: "1px solid var(--border)", borderRadius: "4px", padding: "0.2rem 0.5rem", fontSize: "0.75rem" }}
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", gap: "0.75rem", marginBottom: "0.5rem" }}>
      <button
        type="button"
        onClick={() => setRenaming(true)}
        style={{ background: "transparent", border: "none", color: "var(--text-muted)", fontSize: "0.75rem", padding: 0 }}
      >
        ✎ Rename
      </button>
      <button
        type="button"
        onClick={() => setConfirmingDelete(true)}
        style={{ background: "transparent", border: "none", color: "var(--text-muted)", fontSize: "0.75rem", padding: 0 }}
      >
        🗑 Delete
      </button>
    </div>
  );
}
