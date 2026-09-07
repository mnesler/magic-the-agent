// Regression test: switching the active deck mid-conversation must not leak
// the previous deck into the agent's next reply.
//
// Context: `createDeck` in src/lib/decks/deck-service.ts auto-activates a
// freshly created deck (see the comment there) specifically so the agent's
// system prompt -- which is rebuilt fresh every request via getActiveDeck()
// -- reflects the new deck immediately. But the chat *thread* is NOT reset
// on a deck switch (see getOrCreateThreadId in chat.tsx), so the model still
// has the prior turns discussing the old deck in its conversation history.
// This test proves the fix holds: ask about deck A, switch to deck B in the
// same thread, ask again, and assert the reply names deck B's commander and
// does not name deck A's.
//
// Usage (from repo root, with the dev server already running):
//   cd .claude/skills/e2e-verify && npm install   # once
//   set -a && source ../../../.env.local && set +a
//   cd ../../.. && node .claude/skills/e2e-verify/deck-switch-no-bleed.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "deck-switch");
const VIEWPORT = { width: 1280, height: 900 };

// Deck A is whatever the app auto-seeds for a brand-new user (currently
// "My First Deck" / Atraxa, Praetors' Voice -- see sample-deck-seed.ts).
// Deck B's commander is searched for live rather than hardcoded so the test
// doesn't assume DB internals beyond "this name exists in the commander
// catalog and shares nothing with deck A".
const DECK_B_NAME = "Deck Switch Test Target";
const DECK_B_COMMANDER_QUERY = "Krenko, Mob Boss";

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

async function waitForResponseSettled(page, timeoutMs = 150000) {
  await page.getByRole("button", { name: "Send" }).waitFor({ state: "visible", timeout: timeoutMs });
  await page.waitForTimeout(500);
}

async function checkForErrors(page, consoleErrors) {
  const errorBanner = await page.locator("text=/^Error:/").count();
  const failedToolChips = await page.locator("text=✗ error").count();
  return { errorBanner, failedToolChips, consoleErrorCount: consoleErrors.length };
}

// Returns the rendered text of the most recent "Deck Agent" message bubble,
// with the "Deck Agent" label itself stripped off. Scoped to that one
// bubble (not page/body text) so assertions can't be fooled by the deck
// panel on the left, which independently renders card names.
async function lastAgentReplyText(page) {
  const bubbles = page.locator('xpath=//div[normalize-space(text())="Deck Agent"]/..');
  const count = await bubbles.count();
  if (count === 0) return "";
  const text = await bubbles.nth(count - 1).innerText();
  return text.replace(/^Deck Agent\s*/i, "").trim();
}

async function sendChat(page, text) {
  await page.locator("form textarea").first().fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await waitForResponseSettled(page);
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "deckswitch" });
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

    log("Signing in via Clerk ticket...");
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForURL(/\/chat/, { timeout: 20000 }).catch(() => {});
    if (!page.url().includes("/chat")) {
      await page.goto(`${BASE_URL}/chat`, { waitUntil: "networkidle" });
    }

    // Let the deck panel finish its auto-seed fetch.
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${SHOT_DIR}/00-deck-a-loaded.png`, fullPage: true });

    const deckAName = (await page.locator("aside div").filter({ hasText: /^My First Deck$/ }).first().innerText().catch(() => null))
      ?? (await page.locator("aside >> text=/./").first().innerText().catch(() => "unknown"));
    log("Deck A appears to be:", deckAName);

    // --- Turn 1: ask about deck A ---
    log("Asking about deck A...");
    await sendChat(page, "What's in my deck?");
    const replyA = await lastAgentReplyText(page);
    await page.screenshot({ path: `${SHOT_DIR}/01-deck-a-chat-reply.png`, fullPage: true });
    const errA = await checkForErrors(page, consoleErrors);
    const mentionsAtraxaInA = /atraxa/i.test(replyA);
    checks.push({ step: "deck-a-reply-mentions-atraxa", pass: mentionsAtraxaInA, detail: replyA.slice(0, 300) });
    log(`  reply mentions Atraxa: ${mentionsAtraxaInA}`);

    // --- Switch to a brand-new deck B, same thread ---
    log("Opening '+ New Deck...'...");
    // "aside select" not bare "select": the chat header's thread-switcher
    // added a second <select>, which trips Playwright strict mode.
    await page.locator("aside select").first().selectOption("__new__");
    await page.locator('input[placeholder="Deck name"]').fill(DECK_B_NAME);
    await page.locator('input[placeholder="Search commanders by name..."]').fill(DECK_B_COMMANDER_QUERY);

    const commanderLabel = page.locator("label").filter({ hasText: new RegExp(DECK_B_COMMANDER_QUERY.split(",")[0], "i") }).first();
    // Debounced (300ms) live search against the catalog -- poll instead of
    // a single fixed wait, since API latency varies run to run.
    const foundCommander = await commanderLabel
      .waitFor({ state: "visible", timeout: 8000 })
      .then(() => true)
      .catch(() => false);
    if (!foundCommander) {
      throw new Error(`Commander search for "${DECK_B_COMMANDER_QUERY}" returned no results -- pick a different DECK_B_COMMANDER_QUERY that exists in the ingested card catalog.`);
    }
    const deckBCommanderName = (await commanderLabel.innerText()).trim();
    await commanderLabel.click();
    await page.screenshot({ path: `${SHOT_DIR}/02-create-deck-modal.png`, fullPage: true });

    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForFunction(
      (name) => document.body.innerText.includes(name),
      DECK_B_NAME,
      { timeout: 15000 },
    );
    await page.waitForTimeout(500);
    log("Deck B created and auto-activated:", deckBCommanderName);
    await page.screenshot({ path: `${SHOT_DIR}/03-deck-b-panel.png`, fullPage: true });

    // --- Turn 2: same thread, ask again ---
    log("Asking about deck again (same thread, post-switch)...");
    await sendChat(page, "What's in my deck now?");
    const replyB = await lastAgentReplyText(page);
    await page.screenshot({ path: `${SHOT_DIR}/04-deck-b-chat-reply.png`, fullPage: true });
    const errB = await checkForErrors(page, consoleErrors);

    const mentionsOldDeck = /atraxa|sol ring|chrome mox|mana crypt|smothering tithe|rhystic study|cyclonic rift|esper sentinel|mystical tutor|vampiric tutor/i.test(replyB);
    const commanderFirstName = deckBCommanderName.split(",")[0];
    const mentionsNewCommander = new RegExp(commanderFirstName, "i").test(replyB);

    checks.push({
      step: "deck-b-reply-does-not-mention-deck-a",
      pass: !mentionsOldDeck,
      detail: replyB.slice(0, 300),
    });
    checks.push({
      step: "deck-b-reply-mentions-new-commander",
      pass: mentionsNewCommander,
      detail: `looked for "${commanderFirstName}" in: ${replyB.slice(0, 300)}`,
    });
    log(`  reply mentions deck A card/commander: ${mentionsOldDeck}  (want false)`);
    log(`  reply mentions deck B commander (${commanderFirstName}): ${mentionsNewCommander}  (want true)`);

    const noErrors =
      errA.errorBanner === 0 && errA.failedToolChips === 0 &&
      errB.errorBanner === 0 && errB.failedToolChips === 0 &&
      consoleErrors.length === 0;
    checks.push({ step: "no-error-banners-or-console-errors", pass: noErrors, detail: JSON.stringify({ errA, errB, consoleErrors }) });

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}`);
    }
    fs.writeFileSync(
      `${SHOT_DIR}/results.json`,
      JSON.stringify({ deckAName, deckBCommanderName, replyA, replyB, checks, consoleErrors }, null, 2),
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
