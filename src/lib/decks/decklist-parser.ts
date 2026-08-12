// Pure parser for pasted plain-text decklists -- the format every deck site
// (Moxfield, Archidekt, TappedOut, EDHREC) exports to. No DB access, no
// network calls, so it's cheap to test in isolation.

export interface ParsedDecklist {
  commanderNames: string[];
  cardNames: string[];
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
  const cardNames: string[] = [];
  let section: Section = "main";

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("//")) continue;

    // A lone header line like "Commander:" or "// Sideboard" switches
    // section for subsequent lines.
    const headerMatch = line.match(/^\/*\s*([a-zA-Z ]+?)\s*:?\s*\/*$/);
    const headerKey = headerMatch?.[1]?.toLowerCase().trim();
    if (headerKey && SECTION_HEADERS[headerKey]) {
      section = SECTION_HEADERS[headerKey];
      continue;
    }
    if (section === "skip") continue;

    // Strip a leading quantity ("1", "1x", "1 x") and any trailing
    // set-code/collector-number annotation, e.g. "1 Sol Ring (C21) 263".
    const qtyMatch = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    let name = (qtyMatch ? qtyMatch[2] : line).trim();
    name = name.replace(/\s*\([A-Za-z0-9]{2,6}\)\s*\S*$/, "").trim();
    if (!name) continue;

    if (section === "commander") {
      commanderNames.push(name);
    } else {
      cardNames.push(name);
    }
  }

  return {
    commanderNames,
    cardNames: Array.from(new Set(cardNames)),
  };
}
