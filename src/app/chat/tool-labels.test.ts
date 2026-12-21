import { test } from "node:test";
import assert from "node:assert/strict";
import { describeToolCall } from "./tool-labels";

test("running tool shows present-tense label and subject", () => {
  const d = describeToolCall({ type: "tool-suggestCards", state: "input-available", input: { query: "ramp" } });
  assert.equal(d.state, "running");
  assert.equal(d.label, "Finding card suggestions…");
  assert.equal(d.subject, "ramp");
});

test("finished tool shows past tense and result count", () => {
  const d = describeToolCall({
    type: "tool-lookupCard",
    state: "output-available",
    input: { query: "Sol Ring" },
    output: { results: [1, 2, 3] },
  });
  assert.equal(d.state, "done");
  assert.equal(d.label, "Looked up card");
  assert.equal(d.resultSummary, "3 results");
});

test("proposal summarizes adds and removes", () => {
  const d = describeToolCall({
    type: "tool-proposeDeckChanges",
    state: "output-available",
    output: { adds: [1, 2], removes: [1] },
  });
  assert.equal(d.resultSummary, "+2 / −1");
});

test("errors and unknown tools are humanized", () => {
  const e = describeToolCall({ type: "tool-analyzeDeck", state: "output-error" });
  assert.equal(e.state, "error");
  assert.equal(e.label, "Couldn't complete: analyzing deck");
  const u = describeToolCall({ type: "tool-someNewTool", state: "output-available" });
  assert.equal(u.label, "Some new tool");
});

test("long subjects are truncated", () => {
  const d = describeToolCall({ type: "tool-lookupCard", state: "input-streaming", input: { query: "x".repeat(60) } });
  assert.equal(d.subject?.length, 41);
});
