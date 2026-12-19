import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeDeckAnalysis, verdictFor } from "./deck-analysis";
import type { MTGCard } from "../cards/types";

const card = (overrides: Partial<MTGCard>): MTGCard => ({
  id: "00000000-0000-0000-0000-000000000001",
  name: "Test Card",
  manaCost: "{2}",
  cmc: 2,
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

describe("computeDeckAnalysis", () => {
  it("excludes lands from average CMC and curve buckets", () => {
    const lands = Array.from({ length: 37 }, (_, i) =>
      card({ id: `land-${i}`, name: "Forest", cmc: 0, type: "Basic Land — Forest" }),
    );
    const spells = [
      card({ name: "Sol Ring", cmc: 1, type: "Artifact" }),
      card({ name: "Cultivate", cmc: 3, colors: ["G"], type: "Sorcery" }),
      card({ name: "Atraxa", cmc: 4, colors: ["W", "U", "B", "G"], type: "Legendary Creature" }),
      card({ name: "Craterhoof Behemoth", cmc: 8, colors: ["G"], type: "Creature" }),
    ];

    const res = computeDeckAnalysis([...lands, ...spells]);
    // (1 + 3 + 4 + 8) / 4 = 4.0 — NOT skewed down to 0.4 by 37 lands!
    assert.equal(res.averageCmc, 4);
    assert.deepEqual(res.curve, { "1": 1, "3": 1, "4": 1, "7+": 1 });
    assert.equal(res.colorCount.G, 3);
  });

  it("handles land-only or empty decks without NaN", () => {
    const res = computeDeckAnalysis([card({ type: "Basic Land — Island", cmc: 0 })]);
    assert.equal(res.averageCmc, 0);
    assert.deepEqual(res.curve, {});
    assert.deepEqual(res.archetypes, ["Midrange"]);
  });

  it("does not trigger high-power archetype verdict from singletons", () => {
    const filler = Array.from({ length: 20 }, (_, i) =>
      card({ id: `c-${i}`, name: `Vanilla ${i}`, cmc: 3, type: "Creature", text: "Flying" }),
    );
    const singletons = [
      card({ name: "Cultivate", text: "Search your library for a basic land" }),
      card({ name: "Rhystic Study", text: "You may pay {1}. If you don't, draw a card." }),
      card({ name: "Demonic Tutor", text: "Search your library for a card." }),
    ];
    const res = computeDeckAnalysis([...filler, ...singletons]);
    assert.deepEqual(res.themes, []);
    assert.match(verdictFor(res.archetypes.length, 0), /Casual/);
  });

  it("detects archetypes when real density thresholds are met", () => {
    const rampCards = Array.from({ length: 4 }, (_, i) =>
      card({ id: `r-${i}`, text: "{T}: Add {G} mana." }),
    );
    const tutors = Array.from({ length: 2 }, (_, i) =>
      card({ id: `t-${i}`, text: "Search your library for a card." }),
    );
    const fillers = Array.from({ length: 12 }, (_, i) =>
      card({ id: `f-${i}`, text: "Vigilance" }),
    );
    const res = computeDeckAnalysis([...rampCards, ...tutors, ...fillers]);
    assert.deepEqual(new Set(res.themes), new Set(["ramp", "tutor"]));
    assert.match(verdictFor(res.archetypes.length, 0), /Mid-power/);
  });
});
