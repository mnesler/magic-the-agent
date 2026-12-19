import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseDecklistText } from "./decklist-parser";

describe("parseDecklistText", () => {
  it("parses Commander: and mainboard lines with quantities and set codes", () => {
    const input = `
Commander:
1 Atraxa, Praetors' Voice (CMM) 337

Deck:
1 Sol Ring (C21) 263
2x Arcane Signet
13 Forest (C21) 274
5 Forest
`;
    const parsed = parseDecklistText(input);
    assert.deepEqual(parsed.commanderNames, ["Atraxa, Praetors' Voice"]);
    assert.deepEqual(parsed.cards, [
      { name: "Sol Ring", qty: 1 },
      { name: "Arcane Signet", qty: 2 },
      { name: "Forest", qty: 18 },
    ]);
  });

  it("handles // Sideboard, // Commander, and // Maybeboard headers", () => {
    const input = `
// Commander
1 Krenko, Mob Boss
// Mainboard
1 Sol Ring
10 Mountain
// Sideboard
1 Blood Moon
// Maybeboard
1 Jeska's Will
// Regular comment should still be ignored
`;
    const parsed = parseDecklistText(input);
    assert.deepEqual(parsed.commanderNames, ["Krenko, Mob Boss"]);
    assert.deepEqual(parsed.cards, [
      { name: "Sol Ring", qty: 1 },
      { name: "Mountain", qty: 10 },
    ]);
  });
});
