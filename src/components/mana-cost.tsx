import type { ReactNode } from "react";

// Renders {W}{U}{B}{R}{G}{C}{2}{W/U}{W/P}... mana-cost strings as Scryfall's
// official SVG symbols instead of raw curly-brace text. The SVG filename is
// a mechanical transform of what's between the braces (hybrid/phyrexian
// symbols just drop the "/"), so no lookup table or API call is needed --
// verified directly against https://api.scryfall.com/symbology.
const SYMBOL_PATTERN = /\{([^}]+)\}/g;

function symbolSrc(inner: string): string {
  return `https://svgs.scryfall.io/card-symbols/${inner.replace(/\//g, "")}.svg`;
}

export function ManaCost({ cost, size = "1em" }: { cost: string; size?: number | string }) {
  if (!cost) return null;

  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  SYMBOL_PATTERN.lastIndex = 0;
  while ((match = SYMBOL_PATTERN.exec(cost)) !== null) {
    if (match.index > lastIndex) {
      parts.push(cost.slice(lastIndex, match.index));
    }
    const inner = match[1];
    parts.push(
      <img
        key={`${match.index}-${inner}`}
        src={symbolSrc(inner)}
        alt={`{${inner}}`}
        loading="lazy"
        style={{
          height: size,
          width: size,
          verticalAlign: "-0.15em",
          margin: "0 0.03em",
        }}
      />,
    );
    lastIndex = SYMBOL_PATTERN.lastIndex;
  }
  if (lastIndex < cost.length) {
    parts.push(cost.slice(lastIndex));
  }

  return <>{parts}</>;
}
