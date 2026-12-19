// In-process eval runner for the deck agent. No Clerk, no HTTP: builds the same RequestContext the chat
// route builds, runs each case against a fresh seeded deck, and writes JUnit XML (one testcase per case).
//
//   npx tsx --env-file=.env.local evals/run.mts            # all cases
//   EVAL_FILTER=sol npx tsx --env-file=.env.local evals/run.mts
//   EVAL_RETRIES=2 EVAL_CONCURRENCY=4 EVAL_REPORT=evals/results/junit.xml ...
import fs from "node:fs";
import path from "node:path";
import { RequestContext } from "@mastra/core/request-context";
import { pool } from "@/lib/db/pool";
import { createDeck, setActiveDeck } from "@/lib/decks/deck-service";
import { mastra } from "@/lib/mastra";
import type { ChatRequestContext } from "@/lib/mastra/deck-context";
import { CASES, type Outcome } from "./cases.ts";

const REPORT = process.env.EVAL_REPORT ?? "evals/results/junit.xml";
const RETRIES = Number(process.env.EVAL_RETRIES ?? 1); // extra attempts; a case passes if any attempt passes
const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY ?? 3);
const FILTER = process.env.EVAL_FILTER;
// EVAL_REPEAT=N runs every case N times (no early stop) and reports a pass rate; a case passes when at least
// EVAL_MIN_RATE (default 1) of its runs pass. Use it to measure how flaky a behaviour is.
const REPEAT = Number(process.env.EVAL_REPEAT ?? 1);
const MIN_RATE = Number(process.env.EVAL_MIN_RATE ?? 1);
const COMMANDER = "Atraxa, Praetors' Voice";
const SEED = ["Sol Ring", "Rhystic Study", "Cultivate", "Command Tower", "Swords to Plowshares"];

async function cardId(name: string): Promise<string> {
  const { rows } = await pool.query(`SELECT oracle_id::text AS id FROM mta_cards WHERE name = $1 LIMIT 1`, [name]);
  if (!rows[0]) throw new Error(`card not in DB: ${name}`);
  return rows[0].id;
}

async function runCase(c: (typeof CASES)[number], attempt: number): Promise<Outcome & { ms: number }> {
  const userId = `eval-${c.id}-${attempt}-${crypto.randomUUID().slice(0, 8)}`;
  const t0 = Date.now();
  try {
    const deck = await createDeck(userId, "Eval Deck", [await cardId(COMMANDER)]);
    for (const name of SEED) {
      await pool.query(`INSERT INTO mta_deck_cards (deck_id, card_id) VALUES ($1, $2)`, [deck.id, await cardId(name)]);
    }
    await setActiveDeck(userId, deck.id);

    const rc = new RequestContext<ChatRequestContext>();
    rc.set("userId", userId);
    rc.set("goopMode", false);
    rc.set("activeDeckId", deck.id);
    rc.set("threadId", crypto.randomUUID());

    // A case is one prompt, or a conversation: earlier turns run first and their messages are replayed as history.
    const prompts = Array.isArray(c.prompt) ? c.prompt : [c.prompt];
    const turns: { text: string; tools: string[] }[] = [];
    const history: any[] = [];
    for (const prompt of prompts) {
      history.push({ role: "user", content: prompt });
      const res = await mastra.getAgent("deckAgent").generate(history, { requestContext: rc, maxSteps: 6 });
      history.push(...res.response.messages);
      turns.push({ text: res.text, tools: res.steps.flatMap((s) => s.toolCalls.map((t: any) => t.payload?.toolName ?? t.toolName)) });
    }
    const tools = turns.flatMap((t) => t.tools);
    const text = turns[turns.length - 1].text;
    const { rows: deckRows } = await pool.query(`SELECT name FROM mta_decks WHERE id = $1`, [deck.id]);
    const { rows: cardRows } = await pool.query(
      `SELECT c.name, d.role, d.qty FROM mta_deck_cards d JOIN mta_cards c ON c.oracle_id::text = d.card_id WHERE d.deck_id = $1`,
      [deck.id],
    );
    const outcome: Outcome = { text, tools, turns, deckName: deckRows[0]?.name, cards: cardRows };
    const failures = c.check(outcome);
    return { ...outcome, failures, ms: Date.now() - t0 } as any;
  } finally {
    await pool.query(`DELETE FROM mta_decks WHERE owner_user_id = $1`, [userId]).catch(() => {});
  }
}

const esc = (s: string) => s.replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`).replace(/[^\x09\x0A\x0D\x20-￿]/g, "");

async function main() {
  const cases = CASES.filter((c) => !FILTER || c.id.includes(FILTER));
  const results: { id: string; ms: number; failures: string[]; attempts: number; text: string; tools: string[] }[] = [];
  let next = 0;
  async function worker() {
    while (next < cases.length) {
      const c = cases[next++];
      let last: any;
      let n = 0;
      let passes = 0;
      const runs = REPEAT > 1 ? REPEAT : RETRIES + 1;
      for (; n < runs; n++) {
        try {
          last = await runCase(c, n);
        } catch (e: any) {
          last = { failures: [`error: ${e?.message ?? e}`], ms: 0, text: "", tools: [] };
        }
        if (last.failures.length === 0) {
          passes++;
          if (REPEAT <= 1) break;
        } else if (REPEAT > 1) {
          console.log(`       run ${n + 1}: ${last.failures.join("; ")} | tools=[${last.tools}] | ${last.text.slice(0, 120).replace(/\n/g, " ")}`);
        }
      }
      if (REPEAT > 1) {
        const ok = passes >= Math.ceil(MIN_RATE * REPEAT);
        last = { ...last, failures: ok ? [] : [`pass rate ${passes}/${REPEAT} below ${MIN_RATE}`] };
        console.log(`${ok ? "ok  " : "FAIL"} ${c.id} ${passes}/${REPEAT}`);
      } else {
        console.log(`${last.failures.length ? "FAIL" : "ok  "} ${c.id} (${last.ms}ms, tools=[${last.tools}])`);
        for (const f of last.failures) console.log(`       - ${f}`);
      }
      results.push({ id: c.id, ms: last.ms, failures: last.failures, attempts: n, text: last.text, tools: last.tools });
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  results.sort((a, b) => a.id.localeCompare(b.id));

  const failed = results.filter((r) => r.failures.length).length;
  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuite name="deck-agent-evals" tests="${results.length}" failures="${failed}" time="${results.reduce((s, r) => s + r.ms, 0) / 1000}">`,
    ...results.map((r) =>
      `  <testcase classname="evals" name="${esc(r.id)}" time="${r.ms / 1000}">` +
      (r.failures.length ? `<failure message="${esc(r.failures[0])}">${esc(r.failures.join("\n") + "\n\nreply: " + r.text.slice(0, 800) + "\ntools: " + r.tools.join(","))}</failure>` : "") +
      `</testcase>`),
    `</testsuite>`,
  ].join("\n");
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, xml);
  console.log(`\n${results.length - failed}/${results.length} passed -> ${REPORT}`);
  await pool.end();
  process.exit(failed ? 1 : 0);
}
main();
