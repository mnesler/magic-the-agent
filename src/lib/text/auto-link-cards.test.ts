import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { autoLinkCardNames } from "./auto-link-cards";

describe("autoLinkCardNames", () => {
  it("wraps plain card mentions in bold and preserves longest-match priority", () => {
    const out = autoLinkCardNames(
      "Run Sol Ring alongside Sol Ring of Doom in this list.",
      ["Sol Ring", "Sol Ring of Doom"],
    );
    assert.equal(out, "Run **Sol Ring** alongside **Sol Ring of Doom** in this list.");
  });

  it("does not modify fenced code blocks, inline code, links, or already-bolded names", () => {
    const input = [
      "Keep **Sol Ring** and `Rhystic Study` and [Cyclonic Rift](https://example.com).",
      "```",
      "1 Sol Ring",
      "1 Rhystic Study",
      "```",
      "Add Swords to Plowshares.",
    ].join("\n");

    const out = autoLinkCardNames(input, [
      "Sol Ring",
      "Rhystic Study",
      "Cyclonic Rift",
      "Swords to Plowshares",
    ]);

    assert.equal(
      out,
      [
        "Keep **Sol Ring** and `Rhystic Study` and [Cyclonic Rift](https://example.com).",
        "```",
        "1 Sol Ring",
        "1 Rhystic Study",
        "```",
        "Add **Swords to Plowshares**.",
      ].join("\n"),
    );
  });

  it("produces consistent results across repeated cached-regex calls regardless of name order", () => {
    const a = autoLinkCardNames("Sol Ring and Arcane Signet", ["Sol Ring", "Arcane Signet"]);
    const b = autoLinkCardNames("Arcane Signet and Sol Ring", ["Arcane Signet", "Sol Ring"]);
    assert.equal(a, "**Sol Ring** and **Arcane Signet**");
    assert.equal(b, "**Arcane Signet** and **Sol Ring**");
  });
});
