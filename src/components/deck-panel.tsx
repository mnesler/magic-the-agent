import { getDeck } from "@/lib/mock-deck";

export function DeckPanel() {
  const deck = getDeck();

  return (
    <aside
      style={{
        background: "var(--bg-elev)",
        borderRight: "1px solid var(--border)",
        padding: "1rem",
        overflowY: "auto",
      }}
    >
      <h2
        style={{
          fontSize: "0.85rem",
          color: "var(--text-muted)",
          textTransform: "uppercase",
          letterSpacing: "0.05em",
          marginBottom: "0.5rem",
        }}
      >
        Loaded Deck
      </h2>

      <div
        style={{
          padding: "0.75rem",
          background: "var(--bg-elev-2)",
          borderRadius: "6px",
          border: "1px solid var(--border)",
          marginBottom: "1rem",
        }}
      >
        <div
          style={{
            fontSize: "0.7rem",
            color: "var(--text-muted)",
            textTransform: "uppercase",
          }}
        >
          Commander
        </div>
        <div style={{ fontWeight: 600, fontSize: "1rem" }}>
          {deck.commander.name}
        </div>
        <div
          style={{
            fontFamily: "monospace",
            fontSize: "0.85rem",
            color: "var(--accent-bright)",
          }}
        >
          {deck.commander.manaCost}
        </div>
      </div>

      <div
        style={{
          fontSize: "0.7rem",
          color: "var(--text-muted)",
          textTransform: "uppercase",
          marginBottom: "0.5rem",
        }}
      >
        Cards ({deck.cards.length})
      </div>

      <ul style={{ listStyle: "none", padding: 0 }}>
        {deck.cards.map((card) => (
          <li
            key={card.id}
            style={{
              padding: "0.5rem",
              marginBottom: "0.25rem",
              background: "var(--bg-elev-2)",
              borderRadius: "4px",
              fontSize: "0.85rem",
            }}
          >
            <div style={{ fontWeight: 500 }}>{card.name}</div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: "0.75rem",
                color: "var(--text-muted)",
              }}
            >
              <span style={{ fontFamily: "monospace" }}>{card.manaCost}</span>
              <span>{card.type}</span>
            </div>
          </li>
        ))}
      </ul>

      <div
        style={{
          marginTop: "1rem",
          padding: "0.75rem",
          background: "rgba(184, 134, 11, 0.1)",
          border: "1px solid rgba(184, 134, 11, 0.3)",
          borderRadius: "6px",
          fontSize: "0.75rem",
          color: "var(--text-muted)",
        }}
      >
        Phase 1 MVP — card data is mocked. Real cards coming in Phase 2.
      </div>
    </aside>
  );
}