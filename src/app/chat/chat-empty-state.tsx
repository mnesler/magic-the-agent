"use client";

export function EmptyState({
  hasDeck,
  onSubmit,
}: {
  hasDeck: boolean;
  onSubmit: (text: string) => void;
}) {
  // A deckless user can't get a power assessment or a cut suggestion --
  // point them at creating/importing a deck instead of dead-end prompts.
  const suggestions = hasDeck
    ? [
        "What's in my deck?",
        "Give me a power assessment",
        "What does Sol Ring do?",
        "Suggest a cut for Cyclonic Rift",
      ]
    : [
        "Create a new deck for me",
        "What can you help me with?",
        "What does Sol Ring do?",
      ];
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
        appear inline as the agent works. Toggle <strong>Goop Mode</strong> in
        the header (or type <code>/goop</code>) for an image-only browsing mode.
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
        {suggestions.map((s) => (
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
