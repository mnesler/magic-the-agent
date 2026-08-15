// Verification for phase 2: Goop Mode suggestions blend EDHREC community
// play-rates into the semantic ranking (suggest-cards + synergy-repo's
// getSynergyScores). On a Krenko deck, asking for "ramp pieces" should
// render the image grid with at least one card whose reason cites a real
// play-rate ("Played in NN% of Krenko decks") -- proof the synergy join ran
// -- instead of every reason being the bare similarity fallback.
//
// Usage (from repo root, with the dev server already running):
//   cd .claude/skills/e2e-verify && npm install   # once
//   set -a && source ../../../.env.local && set +a
//   cd ../../.. && node .claude/skills/e2e-verify/goop-synergy-blend.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "goop-synergy-blend");
const VIEWPORT = { width: 1280, height: 900 };

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

async function waitForResponseSettled(page, timeoutMs = 150000) {
  await page.getByRole("button", { name: "Send" }).waitFor({ state: "visible", timeout: timeoutMs });
  await page.waitForTimeout(500);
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
  const { user, email } = await createTestUser(clerk, { label: "goopblend" });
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
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/chat/, { timeout: 60000 }).catch(() => {});
    if (!page.url().includes("/chat")) {
      await page.goto(`${BASE_URL}/chat`, { waitUntil: "domcontentloaded" });
    }
    await page.locator("form textarea").first().waitFor({ state: "visible", timeout: 60000 });
    await page.waitForTimeout(3000);

    log("Creating Krenko deck via '+ New Deck...'...");
    await page.locator("aside select").first().selectOption("__new__");
    await page.locator('input[placeholder="Deck name"]').fill("Goop Blend Test");
    await page.locator('input[placeholder="Search commanders by name..."]').fill("Krenko, Mob Boss");
    const commanderLabel = page.locator("label").filter({ hasText: /Krenko/i }).first();
    await commanderLabel.waitFor({ state: "visible", timeout: 8000 });
    await commanderLabel.click();
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForFunction((n) => document.body.innerText.includes(n), "Goop Blend Test", { timeout: 15000 });
    await page.waitForTimeout(500);

    log("Enabling Goop Mode and asking a query with real Krenko-synergy overlap...");
    await sendChat(page, "/goop");
    await page.waitForTimeout(800);
    // "ramp pieces" was tried first and dropped: text-embedding-3-small
    // ranks cards by lexical/subword overlap on short generic queries, so
    // "ramp" surfaces "Rampaging Raptor"/"Knight Rampager" ahead of actual
    // ramp (Sol Ring ranks ~1040th) -- a real, separate embedding-quality
    // bug (see project memory), not something this test should paper over.
    // This phrasing was verified via diag-overlap.ts to reliably return
    // candidates overlapping Krenko's cached mta_commander_synergy rows.
    await sendChat(page, "cards that make lots of goblin tokens fast");
    await page.screenshot({ path: `${SHOT_DIR}/01-goop-grid.png`, fullPage: true });

    // The grid renders each suggestion as a card image with an add button
    // and its reason text underneath (goop-card-grid.tsx).
    const bodyText = await page.locator("main").innerText().catch(async () => page.locator("body").innerText());
    const playRateReasons = bodyText.match(/Played in \d+% of Krenko decks/g) ?? [];
    const cardImages = await page.locator("img[src*='scryfall']").count();

    checks.push({
      step: "goop-grid-rendered-cards",
      pass: cardImages >= 1,
      detail: `${cardImages} scryfall card images visible`,
    });
    checks.push({
      step: "reasons-cite-community-play-rate",
      pass: playRateReasons.length >= 1,
      detail: `${playRateReasons.length} play-rate reasons: ${playRateReasons.slice(0, 3).join(" | ")}`,
    });
    checks.push({
      step: "no-console-errors",
      pass: consoleErrors.length === 0,
      detail: JSON.stringify(consoleErrors),
    });
    log(`  card images: ${cardImages}; play-rate reasons: ${playRateReasons.length}`);

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}`);
    }
    fs.writeFileSync(
      `${SHOT_DIR}/results.json`,
      JSON.stringify({ playRateReasons, cardImages, checks, consoleErrors }, null, 2),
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
