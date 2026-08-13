// Regression test: switching the active deck WHILE a response is still
// streaming must not leak the other deck into that response.
//
// Context: unlike deck-switch-no-bleed.test.mjs (which covers switching
// *between* turns), this covers switching *mid-turn*. A single chat request
// can span several LLM steps (a tool call, then a final answer), and
// nothing in the UI blocks the deck switcher while a response streams. Each
// deck-scoped tool and the agent's dynamic system prompt used to
// independently ask "what deck is active right now" at whatever moment
// they happened to run -- so a switch mid-flight could make one step
// describe deck A and a later step describe deck B, producing a reply that
// contradicts itself about which deck it's even talking about. Fixed by
// pinning the active deck once per request (src/lib/mastra/deck-context.ts,
// wired in src/app/api/chat/route.ts) so every step of one request reads
// the same snapshot: whichever deck was active the instant the user hit
// Send, regardless of switches that land before the response finishes.
//
// This test fires a prompt against deck B, switches to deck A ~1.5s later
// (while it's still streaming), and asserts the in-flight reply stays about
// deck B throughout (never mentions deck A's commander). A follow-up
// question sent after the response settles is a fresh request and should
// correctly reflect deck A, now the active one.
//
// Usage (from repo root, with the dev server already running):
//   cd .claude/skills/e2e-verify && npm install   # once
//   set -a && source ../../../.env.local && set +a
//   cd ../../.. && node .claude/skills/e2e-verify/mid-stream-switch-no-bleed.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "mid-stream-switch");
const VIEWPORT = { width: 1280, height: 900 };

const DECK_B_NAME = "Mid-Stream Switch Test B";
const DECK_B_COMMANDER_QUERY = "Krenko, Mob Boss";

function log(...args) { console.log(new Date().toISOString().slice(11, 19), ...args); }

async function waitForResponseSettled(page, timeoutMs = 150000) {
  await page.getByRole("button", { name: "Send" }).waitFor({ state: "visible", timeout: timeoutMs });
  await page.waitForTimeout(500);
}

async function lastAgentReplyText(page) {
  const bubbles = page.locator('xpath=//div[normalize-space(text())="Deck Agent"]/..');
  const count = await bubbles.count();
  if (count === 0) return "";
  const text = await bubbles.nth(count - 1).innerText();
  return text.replace(/^Deck Agent\s*/i, "").trim();
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "midstream" });
  log("Created throwaway user:", user.id, email);

  const checks = [];
  let browser;
  try {
    const url = await signInUrl(clerk, user.id, BASE_URL);
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();

    const consoleErrors = [];
    page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
    page.on("pageerror", (err) => consoleErrors.push(String(err)));

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForURL(/\/chat/, { timeout: 20000 }).catch(() => {});
    if (!page.url().includes("/chat")) await page.goto(`${BASE_URL}/chat`, { waitUntil: "networkidle" });
    await page.waitForTimeout(3000);

    log("Creating second deck (Krenko, Mob Boss)...");
    await page.locator("select").selectOption("__new__");
    await page.locator('input[placeholder="Deck name"]').fill(DECK_B_NAME);
    await page.locator('input[placeholder="Search commanders by name..."]').fill(DECK_B_COMMANDER_QUERY);
    const commanderLabel = page.locator("label").filter({ hasText: /Krenko/i }).first();
    await commanderLabel.waitFor({ state: "visible", timeout: 8000 });
    await commanderLabel.click();
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForFunction((n) => document.body.innerText.includes(n), DECK_B_NAME, { timeout: 15000 });
    await page.waitForTimeout(500);
    log("Deck B active. Firing a slow prompt about deck B, then switching to deck A mid-stream...");

    await page.locator("form textarea").first().fill("Give me a power assessment");
    await page.getByRole("button", { name: "Send" }).click();
    await page.waitForTimeout(1500); // let the request actually start streaming

    // Find deck A's <option> by visible text and select it by value --
    // selectOption's `label` matcher wants an exact string, not a regex.
    const options = await page.locator("select option").evaluateAll((els) =>
      els.map((el) => ({ value: el.getAttribute("value"), text: el.textContent })),
    );
    const deckAOption = options.find((o) => o.text?.includes("My First Deck"));
    if (!deckAOption) throw new Error(`Could not find "My First Deck" option among: ${JSON.stringify(options)}`);
    await page.locator("select").selectOption(deckAOption.value);
    log("Switched to deck A while deck B's response was still streaming.");
    await page.screenshot({ path: `${SHOT_DIR}/01-mid-stream-after-switch.png`, fullPage: true });

    await waitForResponseSettled(page);
    const midStreamReply = await lastAgentReplyText(page);
    await page.screenshot({ path: `${SHOT_DIR}/02-mid-stream-final.png`, fullPage: true });
    log("Reply to the in-flight (deck B) request, after switching away:", midStreamReply.slice(0, 200).replace(/\n/g, " "));

    const midStreamMentionsDeckA = /atraxa/i.test(midStreamReply);
    checks.push({
      step: "mid-stream-reply-stays-on-deck-b",
      pass: !midStreamMentionsDeckA,
      detail: midStreamReply.slice(0, 400),
    });
    log(`  mid-stream reply mentions Atraxa (deck A): ${midStreamMentionsDeckA}  (want false)`);

    await page.locator("form textarea").first().fill("What's in my deck now?");
    await page.getByRole("button", { name: "Send" }).click();
    await waitForResponseSettled(page);
    const followUpReply = await lastAgentReplyText(page);
    await page.screenshot({ path: `${SHOT_DIR}/03-followup-after-switch.png`, fullPage: true });
    log("Follow-up reply (should reflect deck A):", followUpReply.slice(0, 300).replace(/\n/g, " "));

    const followUpMentionsDeckA = /atraxa/i.test(followUpReply);
    const followUpMentionsDeckB = /krenko/i.test(followUpReply);
    checks.push({
      step: "followup-reply-reflects-deck-a",
      pass: followUpMentionsDeckA && !followUpMentionsDeckB,
      detail: followUpReply.slice(0, 400),
    });
    log(`  follow-up mentions Atraxa: ${followUpMentionsDeckA} (want true)  mentions Krenko: ${followUpMentionsDeckB} (want false)`);

    const noConsoleErrors = consoleErrors.length === 0;
    checks.push({ step: "no-console-errors", pass: noConsoleErrors, detail: JSON.stringify(consoleErrors) });

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}`);
    }
    fs.writeFileSync(
      `${SHOT_DIR}/results.json`,
      JSON.stringify({ midStreamReply, followUpReply, checks, consoleErrors }, null, 2),
    );
    log(allPass ? "\nALL CHECKS PASSED" : "\nSOME CHECKS FAILED");

    await browser.close();
    if (!allPass) process.exitCode = 1;
  } finally {
    if (browser && browser.isConnected()) await browser.close().catch(() => {});
    await deleteTestUser(clerk, user.id);
    log("Cleaned up test user");
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
