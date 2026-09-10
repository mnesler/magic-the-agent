"use client";

import { useState } from "react";
import type { DeckDetail } from "@/lib/decks/types";
import { formatDecklistForExport } from "@/lib/decks/export-format";

// Copies the deck as a plaintext list to the clipboard -- the standard way
// to get a deck into Moxfield (paste-import) or MTG Arena (its own client
// reads the clipboard on Import), so no download/file-picker flow is
// needed for either target.
export function ExportDeckButton({ deck }: { deck: DeckDetail }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  const handleExport = async () => {
    try {
      await navigator.clipboard.writeText(formatDecklistForExport(deck));
      setStatus("copied");
    } catch {
      setStatus("error");
    } finally {
      setTimeout(() => setStatus("idle"), 1800);
    }
  };

  return (
    <button
      type="button"
      onClick={handleExport}
      title="Copy decklist -- paste into Moxfield or MTG Arena"
      style={{ background: "transparent", border: "none", color: "var(--text-muted)", fontSize: "0.75rem", padding: 0 }}
    >
      {status === "copied" ? "✓ Copied" : status === "error" ? "✗ Copy failed" : "⧉ Export"}
    </button>
  );
}
