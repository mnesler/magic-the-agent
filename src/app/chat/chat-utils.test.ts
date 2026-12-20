import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { UIMessage } from "ai";
import {
  buildCardImageMap,
  seedSeenToolKeys,
  sendTail,
  type ToolPartLike,
} from "./chat-utils";

function makeMsg(id: string, role: "user" | "assistant", text: string): UIMessage {
  return {
    id,
    role,
    parts: [{ type: "text", text }],
  };
}

describe("sendTail", () => {
  it("drops older messages once the char budget is exceeded while keeping at least minMessages", () => {
    const msgs = [
      makeMsg("m1", "user", "a".repeat(200)),
      makeMsg("m2", "assistant", "b".repeat(200)),
      makeMsg("m3", "user", "c".repeat(200)),
      makeMsg("m4", "assistant", "d".repeat(200)),
    ];

    // Budget allows ~2 messages; should return the last 2.
    const trimmed = sendTail(msgs, 550, 2);
    assert.deepEqual(
      trimmed.map((m) => m.id),
      ["m3", "m4"],
    );

    // Even with a tiny budget, always keeps at least minMessages (2).
    const floor = sendTail(msgs, 50, 2);
    assert.deepEqual(
      floor.map((m) => m.id),
      ["m3", "m4"],
    );
  });
});

describe("seedSeenToolKeys", () => {
  it("collects tool keys from assistant messages only, using toolCallId with fallback", () => {
    const messages = [
      {
        id: "u1",
        role: "user",
        parts: [{ type: "tool-createDeck", toolCallId: "ignored-user-call" }],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "text", text: "Done." },
          { type: "tool-importDecklist", toolCallId: "tc-1" },
          { type: "tool-renameDeck" },
        ],
      },
    ] as unknown as UIMessage[];

    const keys = seedSeenToolKeys(messages);
    assert.equal(keys.has("ignored-user-call"), false);
    assert.equal(keys.has("tc-1"), true);
    assert.equal(keys.has("a1-tool-renameDeck"), true);
    assert.equal(keys.size, 2);
  });
});

describe("buildCardImageMap", () => {
  it("merges completed tool results and cardImages escape hatch while ignoring incomplete parts", () => {
    const parts: ToolPartLike[] = [
      {
        type: "tool-lookupCard",
        state: "input-available",
        output: {
          results: [{ name: "Ignored Card", imageUrl: "https://img/ignored.jpg" }],
        },
      },
      {
        type: "tool-suggestCards",
        state: "output-available",
        output: {
          results: [{ name: "Sol Ring", imageUrl: "https://img/sol-ring.jpg" }],
        },
      },
      {
        type: "tool-findCombos",
        state: "output-available",
        output: {
          cardImages: [{ name: "Thassa's Oracle", imageUrl: "https://img/thoracle.jpg" }],
        },
      },
    ];

    const map = buildCardImageMap(parts);
    assert.equal(map.get("sol ring"), "https://img/sol-ring.jpg");
    assert.equal(map.get("thassa's oracle"), "https://img/thoracle.jpg");
    assert.equal(map.has("ignored card"), false);
  });
});
