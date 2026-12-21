// Human-readable descriptions for agent tool calls, so the chat shows
// "Searched cards for 'ramp' · 12 results" instead of raw
// `suggestCards({"query":"ramp"})` JSON. Pure + unit-tested.

const TOOL_LABELS: Record<string, [running: string, done: string]> = {
  lookupCard: ["Looking up card", "Looked up card"],
  listDeckCards: ["Reading your deck", "Read your deck"],
  analyzeDeck: ["Analyzing deck", "Analyzed deck"],
  proposeDeckChanges: ["Drafting deck changes", "Drafted deck changes"],
  fillDeck: ["Filling out deck", "Filled out deck"],
  suggestCards: ["Finding card suggestions", "Found card suggestions"],
  findCombos: ["Searching for combos", "Searched for combos"],
  commanderSynergies: ["Finding commander synergies", "Found commander synergies"],
  manaBaseCheck: ["Checking mana base", "Checked mana base"],
  importDecklist: ["Importing decklist", "Imported decklist"],
  findCheaperAlternative: ["Finding cheaper alternatives", "Found cheaper alternatives"],
  listDecks: ["Listing your decks", "Listed your decks"],
  createDeck: ["Creating deck", "Created deck"],
  renameDeck: ["Renaming deck", "Renamed deck"],
  switchDeck: ["Switching deck", "Switched deck"],
  deleteDeck: ["Deleting deck", "Deleted deck"],
};

// Input keys worth surfacing as the "subject" of a call, in priority order.
const SUBJECT_KEYS = ["query", "name", "cardName", "card", "commander", "newName", "deckName"];

export type ToolChipState = "running" | "done" | "error";

export interface ToolDescription {
  state: ToolChipState;
  label: string;
  subject?: string;
  resultSummary?: string;
}

/** "findCheaperAlternative" -> "Find cheaper alternative" */
function humanizeName(name: string): string {
  const words = name.replace(/[-_]/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "Tool";
}

function pickSubject(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const rec = input as Record<string, unknown>;
  for (const key of SUBJECT_KEYS) {
    const v = rec[key];
    if (typeof v === "string" && v.trim()) {
      const s = v.trim();
      return s.length > 40 ? `${s.slice(0, 40)}…` : s;
    }
  }
  return undefined;
}

function summarizeOutput(output: unknown): string | undefined {
  if (!output || typeof output !== "object") return undefined;
  const rec = output as Record<string, unknown>;
  const adds = Array.isArray(rec.adds) ? rec.adds.length : 0;
  const removes = Array.isArray(rec.removes) ? rec.removes.length : 0;
  if (adds || removes) return `+${adds} / −${removes}`;
  for (const key of ["results", "cards", "suggestions", "commanders", "combos", "assembled", "decks", "alternatives"]) {
    const v = rec[key];
    if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? "result" : "results"}`;
  }
  return undefined;
}

export function describeToolCall(part: { type: string; state?: string; input?: unknown; output?: unknown }): ToolDescription {
  const toolName = part.type.replace(/^tool-/, "");
  const [running, done] = TOOL_LABELS[toolName] ?? [humanizeName(toolName), humanizeName(toolName)];
  const subject = pickSubject(part.input);

  if (part.state === "output-error") {
    return { state: "error", label: `Couldn't complete: ${running.toLowerCase()}`, subject };
  }
  if (part.state === "output-available") {
    return { state: "done", label: done, subject, resultSummary: summarizeOutput(part.output) };
  }
  return { state: "running", label: `${running}…`, subject };
}
