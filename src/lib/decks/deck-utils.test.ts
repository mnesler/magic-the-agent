import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getColorIdentity, isWithinColorIdentity } from "./color-identity";
import { getPrimaryCategory } from "./categorize";
import { errorResponse, isUuid } from "./http";
import { userConfirmedDeletion } from "./delete-confirmation";
import { autoLinkCardNames } from "../text/auto-link-cards";
import type { MTGCard } from "../cards/types";

const cardStub = (overrides: Partial<MTGCard>): MTGCard => ({
  id: "00000000-0000-0000-0000-000000000001",
  name: "Stub",
  manaCost: "",
  cmc: 0,
  colors: [],
  colorIdentity: [],
  type: "Artifact",
  rarity: "common",
  text: "",
  imageUrl: "",
  producedMana: [],
  priceUsd: null,
  ...overrides,
});

describe("color-identity & categorize", () => {
  it("computes deduplicated commander color identity and subset legality", () => {
    const commanders = [
      cardStub({ colorIdentity: ["G", "W"] }),
      cardStub({ colorIdentity: ["U", "B", "G"] }),
    ];
    const identity = getColorIdentity(commanders);
    assert.deepEqual(new Set(identity), new Set(["W", "U", "B", "G"]));
    assert.equal(identity.length, 4);
    assert.equal(isWithinColorIdentity(cardStub({ colorIdentity: ["U", "G"] }), identity), true);
    assert.equal(isWithinColorIdentity(cardStub({ colorIdentity: ["R"] }), identity), false);
    assert.equal(isWithinColorIdentity(cardStub({ colorIdentity: [] }), identity), true);
  });

  it("prioritizes Creature over Artifact for Artifact Creatures", () => {
    assert.equal(getPrimaryCategory("Artifact Creature — Construct"), "Creature");
    assert.equal(getPrimaryCategory("Legendary Planeswalker — Teferi"), "Planeswalker");
    assert.equal(getPrimaryCategory("Basic Land — Forest"), "Land");
  });
});

describe("decks/http helpers", () => {
  it("validates UUIDs and maps Postgres 22P02 to 400", async () => {
    assert.equal(isUuid("550e8400-e29b-41d4-a716-446655440000"), true);
    assert.equal(isUuid("not-a-uuid"), false);

    const res = errorResponse({ code: "22P02" });
    assert.equal(res.status, 400);
    assert.equal(await res.text(), "Invalid identifier format");
  });
});

describe("delete-confirmation & auto-link-cards", () => {
  it("recognizes explicit confirmation and rejects hedged replies", () => {
    const asked = [
      { role: "user", content: "Delete my deck" },
      { role: "assistant", content: 'Are you sure you want to delete "Eval Deck"? Reply yes to confirm.' },
    ];
    assert.equal(userConfirmedDeletion([...asked, { role: "user", content: "yes, delete it" }], "Eval Deck"), true);
    assert.equal(userConfirmedDeletion([...asked, { role: "user", content: "yes, wait actually don't" }], "Eval Deck"), false);
    assert.equal(userConfirmedDeletion([...asked, { role: "user", content: "no, keep it" }], "Eval Deck"), false);
  });

  it("ignores stale dry-runs from earlier turns and mismatched deck names", () => {
    const staleHistory = [
      { role: "user", content: "Delete my deck" },
      { role: "assistant", content: [{ type: "tool-call", toolName: "deleteDeck" }] },
      { role: "assistant", content: 'Are you sure you want to delete "Deck A"? Reply yes to confirm.' },
      { role: "user", content: "no, keep it" },
      { role: "assistant", content: "Okay, keeping Deck A. Want me to check your mana base?" },
      { role: "user", content: "yes" },
    ];
    assert.equal(userConfirmedDeletion(staleHistory, "Deck A"), false);

    const wrongDeck = [
      { role: "user", content: "Delete Deck A" },
      { role: "assistant", content: 'Are you sure you want to delete "Deck A"? Reply yes to confirm.' },
      { role: "user", content: "yes" },
    ];
    assert.equal(userConfirmedDeletion(wrongDeck, "Deck B"), false);
  });

  it("auto-links unbolded card names without double-wrapping bold or code spans", () => {
    const out = autoLinkCardNames(
      "Play Sol Ring before **Sol Ring** or `Sol Ring` and Arcane Signet.",
      ["Sol Ring", "Arcane Signet"],
    );
    assert.equal(
      out,
      "Play **Sol Ring** before **Sol Ring** or `Sol Ring` and **Arcane Signet**.",
    );
  });
});
