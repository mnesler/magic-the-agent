"use client";

import { useState } from "react";
import type { DeckDetail } from "@/lib/decks/types";
import { Button } from "@/components/ui/button";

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
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          Save
        </Button>
        <Button variant="ghost" size="sm" onClick={cancelRename} disabled={busy}>
          Cancel
        </Button>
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
          fontSize: "var(--fs-xs)",
          color: "var(--text-muted)",
        }}
      >
        Delete this deck?
        <Button variant="danger" size="sm" onClick={submitDelete} disabled={busy}>
          Delete
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)}>
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", gap: "0.75rem", marginBottom: "0.5rem" }}>
      <Button variant="quiet" size="sm" onClick={() => setRenaming(true)}>
        ✎ Rename
      </Button>
      <Button variant="quiet" size="sm" onClick={() => setConfirmingDelete(true)}>
        🗑 Delete
      </Button>
    </div>
  );
}
