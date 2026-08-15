// Verification: the commander-synergies tool answers "what cards work well
// with my commander?" with real EDHREC-backed recommendations.
//
// Creates a fresh Krenko, Mob Boss deck (via the create-deck modal), asks
// the synergy question, and asserts the agent's reply names known Krenko
// staples with percentage stats -- i.e. the answer came from the EDHREC
// synergy table (src/lib/cards/synergy-repo.ts), not a vague semantic
// search. The staple list below is stable community consensus (all >60%
// inclusion on EDHREC for years), so matching any two is a safe assertion.
//
// Usage (from repo root, with the dev server already running):
//   cd .claude/skills/e2e-verify && npm install   # once
//   set -a && source ../../../.env.local && set +a
//   cd ../../.. && node .claude/skills/e2e-verify/commander-synergies.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "commander-synergies");
const VIEWPORT = { width: 1280, height: 900 };

const DECK_NAME = "Synergy Test Deck";
const COMMANDER_QUERY = "Krenko, Mob Boss";
const KNOWN_STAPLES = [
  "goblin warchief",
  "skirk prospector",
  "goblin matron",
  "goblin chieftain",
  "impact tremors",
  "goblin bombardment",
  "pashalik mons",
  "brightstone ritual",
  "goblin king",
];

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
  const { user, email } = await createTestUser(clerk, { label: "synergies" });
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
    // networkidle never settles on a cold dev compile -- wait for the chat
    // textarea instead, which only renders once /chat is actually up.
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/chat/, { timeout: 60000 }).catch(() => {});
    if (!page.url().includes("/chat")) {
      await page.goto(`${BASE_URL}/chat`, { waitUntil: "domcontentloaded" });
    }
    await page.locator("form textarea").first().waitFor({ state: "visible", timeout: 60000 });

    // Let the deck panel finish its auto-seed fetch.
    await page.waitForTimeout(3000);

    // --- Create a fresh Krenko deck so the synergy target is deterministic ---
    log("Creating Krenko deck via '+ New Deck...'...");
    // There are two <select>s (deck switcher in the aside, thread switcher
    // labeled "Conversation") -- scope to the deck panel's.
    await page.locator("aside select").first().selectOption("__new__");
    await page.locator('input[placeholder="Deck name"]').fill(DECK_NAME);
    await page.locator('input[placeholder="Search commanders by name..."]').fill(COMMANDER_QUERY);
    const commanderLabel = page.locator("label").filter({ hasText: /Krenko/i }).first();
    await commanderLabel.waitFor({ state: "visible", timeout: 8000 });
    await commanderLabel.click();
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForFunction(
      (name) => document.body.innerText.includes(name),
      DECK_NAME,
      { timeout: 15000 },
    );
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOT_DIR}/00-krenko-deck-created.png`, fullPage: true });

    // --- The question this feature exists for ---
    log("Asking: what cards work well with my commander?");
    await sendChat(page, "What cards work well with my commander?");
    const reply = await lastAgentReplyText(page);
    await page.screenshot({ path: `${SHOT_DIR}/01-synergy-reply.png`, fullPage: true });
    const err = await checkForErrors(page, consoleErrors);

    const staplesHit = KNOWN_STAPLES.filter((s) => reply.toLowerCase().includes(s));
    const hasPercentages = /\d+%/.test(reply);

    checks.push({
      step: "reply-names-known-krenko-staples",
      pass: staplesHit.length >= 2,
      detail: `matched ${staplesHit.length}: [${staplesHit.join(", ")}] in: ${reply.slice(0, 400)}`,
    });
    checks.push({
      step: "reply-cites-percentage-stats",
      pass: hasPercentages,
      detail: reply.slice(0, 400),
    });
    checks.push({
      step: "no-error-banners-or-console-errors",
      pass: err.errorBanner === 0 && err.failedToolChips === 0 && consoleErrors.length === 0,
      detail: JSON.stringify({ err, consoleErrors }),
    });
    log(`  staples matched: ${staplesHit.length} (${staplesHit.join(", ")})`);
    log(`  cites percentages: ${hasPercentages}`);

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}`);
    }
    fs.writeFileSync(
      `${SHOT_DIR}/results.json`,
      JSON.stringify({ reply, checks, consoleErrors }, null, 2),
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
