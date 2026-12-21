import { CardNameSpan } from "@/components/card-name-span";
import { ManaCost } from "@/components/mana-cost";
import type { MTGCard } from "@/lib/cards/types";

export function CommanderCard({ commanders }: { commanders: MTGCard[] }) {
  return (
    <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
      {commanders.map((c) => (
        <div
          key={c.id}
          className="commander-card"
          style={{
            flex: 1,
            minWidth: 0,
            borderRadius: "8px",
            padding: "0.75rem",
            background: "var(--bg-elev-2)",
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
          <div style={{ fontWeight: 600, fontSize: "0.95rem" }}>
            <CardNameSpan imageUrl={c.imageUrl}>{c.name}</CardNameSpan>
          </div>
          <div
            style={{
              fontVariantNumeric: "tabular-nums",
              fontSize: "0.8rem",
              color: "var(--accent-bright)",
            }}
          >
            <ManaCost cost={c.manaCost} />
          </div>
        </div>
      ))}
    </div>
  );
}
