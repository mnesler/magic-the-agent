// Pure parser for pasted plain-text decklists -- the format every deck site
// (Moxfield, Archidekt, TappedOut, EDHREC) exports to. No DB access, no
// network calls, so it's cheap to test in isolation.

export interface ParsedDecklist {
  commanderNames: string[];
  cards: { name: string; qty: number }[];
}

type Section = "commander" | "main" | "skip";

const SECTION_HEADERS: Record<string, Section> = {
  commander: "commander",
  commanders: "commander",
  deck: "main",
  mainboard: "main",
  maindeck: "main",
  library: "main",
  sideboard: "skip",
  maybeboard: "skip",
  considering: "skip",
};

export function parseDecklistText(text: string): ParsedDecklist {
  const commanderNames: string[] = [];
  // name (lowercased) -> { name as first seen, summed qty }
  const cardQty = new Map<string, { name: string; qty: number }>();
  let section: Section = "main";

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // A lone header line like "Commander:" or "// Sideboard" switches
    // section for subsequent lines -- check this BEFORE skipping generic
    // "//" comments, otherwise "// Sideboard" is unreachable dead code.
    const headerMatch = line.match(/^\/*\s*([a-zA-Z ]+?)\s*:?\s*\/*$/);
    const headerKey = headerMatch?.[1]?.toLowerCase().trim();
    if (headerKey && SECTION_HEADERS[headerKey]) {
      section = SECTION_HEADERS[headerKey];
      continue;
    }
    if (line.startsWith("//")) continue;
    if (section === "skip") continue;

    // Capture a leading quantity ("1", "1x", "1 x") and strip any trailing
    // set-code/collector-number annotation, e.g. "13 Forest (C21) 263".
    const qtyMatch = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    const qty = qtyMatch ? Math.max(1, parseInt(qtyMatch[1], 10)) : 1;
    let name = (qtyMatch ? qtyMatch[2] : line).trim();
    name = name.replace(/\s*\([A-Za-z0-9]{2,6}\)\s*\S*$/, "").trim();
    if (!name) continue;

    if (section === "commander") {
      commanderNames.push(name);
    } else {
      const key = name.toLowerCase();
      const existing = cardQty.get(key);
      if (existing) existing.qty += qty;
      else cardQty.set(key, { name, qty });
    }
  }

  return {
    commanderNames,
    cards: Array.from(cardQty.values()),
  };
}
