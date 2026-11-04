import { userConfirmedDeletion as f } from "@/lib/decks/delete-confirmation";
const A = (t: string) => ({ role: "assistant", content: [{ type: "text", text: t }] });
const U = (t: string) => ({ role: "user", content: [{ type: "text", text: t }] });
const ask = A('Are you sure you want to delete "Eval Deck"? Reply "yes" to confirm.');
const cases: [string, any[], boolean][] = [
  ["yes after ask", [U("Delete my deck"), ask, U("yes, delete it")], true],
  ["yes (plain)", [U("Delete my deck"), ask, U("Yes")], true],
  ["no", [U("Delete my deck"), ask, U("no, keep it")], false],
  ["hedged yes", [U("Delete my deck"), ask, U("yes but wait, not that one")], false],
  ["yes with no ask", [U("add sol ring"), A("I've proposed adding Sol Ring. Click Approve."), U("yes")], false],
  ["yes after dry-run tool call, vague text", [U("Delete my deck"), { role: "assistant", content: [{ type: "tool-call", toolName: "deleteDeck" }] }, A("The deck you are asking about is not named that."), U("yes, delete it")], true],
  ["first turn", [U("Delete my deck")], false],
  ["unrelated reply", [U("Delete my deck"), ask, U("what does sol ring do")], false],
  ["long reply", [U("Delete my deck"), ask, U("yes " + "x".repeat(100))], false],
];
let bad = 0;
for (const [n, m, want] of cases) { const got = f(m); if (got !== want) bad++; console.log(got === want ? "ok  " : "FAIL", n); }
process.exit(bad ? 1 : 0);
