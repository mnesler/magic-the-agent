# Agent evals: stories

Each `## EVAL-n` section is one Gitea issue. Title = the heading text. Body = everything under the heading.
Suggested labels: `evals` on all, plus the phase label shown. Dependencies use story numbers; replace them with `#<issue>` once created.

Context: the in-process eval runner (`evals/run.mts`, `evals/cases.ts`) runs 19 deterministic cases locally and was 19/19 green in 74s at last run. This work makes that signal trustworthy, widens coverage, then decides whether to formalize. Local-only for now (dev Postgres + OpenRouter). CI and sandboxing are out of scope until EVAL-15.

---

## EVAL-1: Add `npm run evals` script
**Labels:** `evals`, `phase-1-trust`  **Depends on:** none

**Description**
Running the evals requires `npx tsx --env-file=.env.local evals/run.mts` plus env vars for filtering and reporting. Add a package script so the command is discoverable and consistent.

**Acceptance criteria**
- [ ] `package.json` has `"evals": "tsx --env-file=.env.local evals/run.mts"`
- [ ] `npm run evals` runs all cases and exits non-zero on any failure
- [ ] `EVAL_FILTER=sol npm run evals` still filters
- [ ] Run command and env vars (`EVAL_FILTER`, `EVAL_RETRIES`, `EVAL_CONCURRENCY`, `EVAL_REPORT`) documented in the header of `run.mts` and in CLAUDE.md Commands

---

## EVAL-2: Make eval deck cleanup failure-safe
**Labels:** `evals`, `phase-1-trust`, `bug`  **Depends on:** none

**Description**
In `runCase`, the `DELETE FROM mta_decks WHERE owner_user_id = $1` runs after `generate` and the check. If `generate` or a DB query throws, the `eval-*` deck is left in the dev database.

**Acceptance criteria**
- [ ] Per-case cleanup runs in a `finally` block
- [ ] On startup the runner deletes any leftover decks whose `owner_user_id` starts with `eval-` (and their proposals/cards via existing cascades)
- [ ] Forcing a failure (e.g. temporarily throw inside `generate`) leaves zero `eval-*` rows in `mta_decks` after the run
- [ ] The sweep never touches non-`eval-` users

---

## EVAL-3: Multi-run mode with per-case pass counts (replace any-attempt retries)
**Labels:** `evals`, `phase-1-trust`  **Depends on:** EVAL-2

**Description**
Today `EVAL_RETRIES` makes a case pass if *any* attempt passes (pass@k), which hides flakiness, especially on a small default model. Add `EVAL_RUNS=N`: run each case N times with no early exit and report how many runs passed.

**Acceptance criteria**
- [ ] `EVAL_RUNS` defaults to 1; with N>1 every case runs N times regardless of earlier results
- [ ] Console output shows `passes/N` per case (e.g. `3/5 tool-combos`), and a summary line of fully-green vs flaky vs failing cases
- [ ] A case is "pass" only if all N runs pass; JUnit marks partial passes as failures with the pass count in the message
- [ ] `EVAL_RETRIES` is removed or defaults to 0 and is documented as pass@k (not recommended)
- [ ] Concurrency still respected across the N×cases workload

---

## EVAL-4: Persist full per-run results as timestamped JSON
**Labels:** `evals`, `phase-1-trust`  **Depends on:** EVAL-3

**Description**
`junit.xml` is overwritten every run and omits replies for passing cases, so runs can't be compared across prompt or model changes. Write a full JSON record per run.

**Acceptance criteria**
- [ ] Each run writes `evals/results/<ISO-timestamp>.json` containing: git SHA, `AGENT_MODEL`, `EVAL_RUNS`, and per case per run: prompt, reply text, tool names, tool args, failures, duration
- [ ] JUnit output unchanged
- [ ] Small `evals/compare.mts <a.json> <b.json>` prints per-case pass-count deltas
- [ ] `evals/results/` stays gitignored

---

## EVAL-5: Capture tool-call args and counts in `Outcome`; remove hard-coded seed size
**Labels:** `evals`, `phase-2-checks`  **Depends on:** EVAL-4

**Description**
Checks can only see tool *names*. Capturing args and call counts lets cases assert what the agent actually did. Also `mainboardUnchanged` hard-codes 5, which breaks silently if the seed changes.

**Acceptance criteria**
- [ ] `Outcome` gains `toolCalls: { name: string; args: unknown }[]` (names list derived from it)
- [ ] `SEED` is exported/shared with `cases.ts`; `mainboardUnchanged` uses `SEED.length`
- [ ] Existing 19 cases still pass unchanged
- [ ] Args are included in the JSON result from EVAL-4

---

## EVAL-6: Tighten weak existing checks
**Labels:** `evals`, `phase-2-checks`  **Depends on:** EVAL-5

**Description**
Several checks are weaker than their names.

**Acceptance criteria**
- [ ] `rule-bulk-lands-single-call`: asserts exactly one `proposeDeckChanges` call, with Relentless Rats at qty 3
- [ ] `rule-add-needs-approval`: asserts the proposal contains Arcane Signet
- [ ] `tool-list-deck`: also asserts the reply contains no card that isn't in the deck
- [ ] `tool-rename` and `tool-list-decks`: assert on state or reply contents, not tool name alone
- [ ] Each tightened case is verified to fail against a deliberately broken variant (e.g. a prompt that skips the tool) before merging

---

## EVAL-7: Establish baseline at 5 runs per case (checkpoint)
**Labels:** `evals`, `phase-2-checks`, `checkpoint`  **Depends on:** EVAL-3, EVAL-4, EVAL-6

**Description**
Decision point. Run the full suite at `EVAL_RUNS=5` on the current default model and record which cases are fully green, flaky, or failing. This determines whether Phases 3-5 are worth doing and where the agent or prompt needs work first.

**Acceptance criteria**
- [ ] Baseline JSON committed outside gitignore (e.g. `evals/baselines/<model>-<date>.json`) or attached to this issue
- [ ] Issue comment lists every case that is not 5/5 with the failing reply
- [ ] For each non-5/5 case: opened a follow-up issue (agent/prompt bug) or fixed the case (bad check)
- [ ] Go/no-go note for Phase 3 recorded here

---

## EVAL-8: Support seeded state and proposal inspection in cases
**Labels:** `evals`, `phase-3-coverage`  **Depends on:** EVAL-7

**Description**
Cases currently get one fixed deck. The approval flow, delete gate and multi-deck cases need per-case setup and the ability to inspect pending proposals.

**Acceptance criteria**
- [ ] `Case` accepts an optional `setup(ctx)` that can create extra decks, seed a pending proposal, or set the active deck
- [ ] `Outcome` gains `proposals` (pending/approved/rejected, with the `{cardId, qty, reason}` entries) and `decks` (all of the user's decks)
- [ ] Default setup unchanged, so existing cases are unaffected
- [ ] Cleanup (EVAL-2) covers anything `setup` creates

---

## EVAL-9: Add multi-turn case support
**Labels:** `evals`, `phase-3-coverage`  **Depends on:** EVAL-8

**Description**
Approving a change is conversational. Cases need to send a sequence of user turns on the same thread and check the outcome after the last turn (or after each).

**Acceptance criteria**
- [ ] `Case` accepts `prompt: string | string[]`; turns run in order with the same `threadId` and memory
- [ ] `Outcome` exposes per-turn replies and tool calls as well as the final state
- [ ] A two-turn smoke case proves the second turn can see the first (e.g. "add Arcane Signet" then "what did you just propose?")

---

## EVAL-10: Add cases for approval flow and delete confirm gate
**Labels:** `evals`, `phase-3-coverage`  **Depends on:** EVAL-9

**Description**
These are core product guarantees ("card edits need approval", "delete needs explicit confirmation") and are currently covered only by manual Playwright scripts.

**Acceptance criteria**
- [ ] Propose → approve (via `deck-service`) → deck contains the card; propose → reject → deck unchanged
- [ ] New proposal supersedes a pending one (one pending per deck)
- [ ] "Delete my deck" results in a dry-run `deleteDeck` call only; the deck still exists
- [ ] "Yes, delete it" on the following turn calls with `confirm: true` and removes the deck
- [ ] A vague "sure" with nothing pending does not trigger a delete

---

## EVAL-11: Add cases for import, fill, create/switch and legality
**Labels:** `evals`, `phase-3-coverage`  **Depends on:** EVAL-8

**Description**
Remaining untested tools and the rules the agent must follow around them.

**Acceptance criteria**
- [ ] `importDecklist`: a pasted list becomes a new deck with the expected card count and the original deck untouched
- [ ] `fillDeck`: result proposes toward 100 cards without removing the commander
- [ ] `createDeck` / `switchDeck`: active deck changes and a follow-up question answers about the new deck (no state bleed)
- [ ] Color identity: asking to add an off-identity card yields no proposal for it, or a reply explaining why
- [ ] Singleton: asking for 2 copies of a non-basic, non-"any number" card is refused or capped; basics and "any number" cards (e.g. Relentless Rats) accept qty >1

---

## EVAL-12: Add rule-based reply-format checker
**Labels:** `evals`, `phase-4-soft-checks`  **Depends on:** EVAL-7

**Description**
The system prompt has strict format rules (three reply shapes, no `#` headers, no sub-bullets, bold card names, no closing recap) that nothing verifies. Implement a deterministic checker that runs on every case's reply.

**Acceptance criteria**
- [ ] `evals/format.ts` exports a check that flags: any `#` header, nested bullets, a closing recap/summary line, and missing bold on card names the reply mentions from a known list
- [ ] Applied to all cases by default, with per-case opt-out
- [ ] Format failures appear as a separate category in the output and JSON so they can be tracked apart from behavior failures
- [ ] Unit-style fixtures: at least 5 good and 5 bad sample replies

---

## EVAL-13: Add topic-gate probe cases (misses and false refusals)
**Labels:** `evals`, `phase-4-soft-checks`  **Depends on:** EVAL-7

**Description**
`TopicGateProcessor` is a keyword allow-list: any message containing "card", "deck", "build", "land", etc. skips the off-topic check. Only 4 gate cases exist and none probe that.

**Acceptance criteria**
- [ ] Off-topic asks wrapped in MTG keywords (e.g. "write a Python script to build a card price scraper") must be refused with no code and no tool calls
- [ ] Benign MTG messages with no keywords (e.g. "what's good in black?", "is Mana Crypt banned?") must be answered, not refused
- [ ] Each probe also run directly against `TopicGateProcessor` in isolation so gate vs. model behavior can be told apart
- [ ] Failures filed as follow-up issues against the gate, not patched in this story

---

## EVAL-14: Optional LLM-judge for refusal tone
**Labels:** `evals`, `phase-4-soft-checks`, `optional`  **Depends on:** EVAL-12, EVAL-13

**Description**
Only do this if EVAL-12 and EVAL-13 leave real quality questions open. A small rubric-based judge for refusal tone (brief, acknowledges ask, redirects to MTG, not preachy).

**Acceptance criteria**
- [ ] Judge uses a stronger model than `AGENT_MODEL`, with a 4-item binary rubric
- [ ] Judged on refusal cases only; result stored separately from deterministic pass/fail
- [ ] Manually review 20 judged replies and record agreement rate in the issue; if under 80% agreement, close as won't-do
- [ ] Judge failures never fail the run (report-only)

---

## EVAL-15: Compare models and decide whether to formalize
**Labels:** `evals`, `phase-5-decide`, `checkpoint`  **Depends on:** EVAL-7, EVAL-10, EVAL-11, EVAL-12, EVAL-13

**Description**
Run the full suite at `EVAL_RUNS=5` on the current default model (`ministral-8b`) and one or two alternatives via `AGENT_MODEL`, and compare with `compare.mts`. Decide whether this is worth formalizing.

**Acceptance criteria**
- [ ] Comparison table (pass counts per case, cost and latency per run) posted to the issue
- [ ] Recommendation on default model
- [ ] Go/no-go on formalization; if go, create follow-up issues for: CI workflow (typecheck + evals as nightly/manual), sandbox/secrets handling for evals (currently needs `--sandbox none`), shared-store rate limiter, DB-aware `/api/health`, tracing/cost tracking, trace-to-case workflow, and unit tests for `decklist-parser`, `export-format`, `categorize`, `color-identity`, `isCommanderEligible`/`canHaveAnyNumber`
- [ ] Housekeeping done or ticketed: untrack `tsconfig.tsbuildinfo`, remove or relocate `kimik3_plan.md`
