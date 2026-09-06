// Verification for the corpus-rebuild feature: in Goop Mode, a bare short
// query like "ramp" must now return REAL ramp cards. Two mechanisms feed
// this: (1) the re-embedded corpus (name excluded, LLM functional summary +
// Scryfall tags included) fixed short-query semantic recall, and (2) the
// new tagHint path (suggest-cards -> searchCardsByTag) injects cards
// confirmed-tagged "ramp" into the candidate pool deterministically.
//
// The historical failure mode this guards against: "ramp" used to rank
// name-substring matches (Rampaging Raptor, Knight Rampager) at the top
// while Sol Ring sat at ~#1040 -- goop-synergy-blend.test.mjs had to dodge
// the word "ramp" entirely because of it.
//
// Usage (from repo root, with the dev server already running):
//   set -a && source .env.local && set +a
//   node .claude/skills/e2e-verify/goop-taghint-ramp.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "goop-taghint-ramp");
const VIEWPORT = { width: 1280, height: 900 };

// Iconic ramp legal in a mono-red (R/colorless) deck. The grid shows 6
// suggestions; requiring >=2 from this list proves real ramp is surfacing
// without over-pinning to one exact ranking.
const KNOWN_RAMP = [
  "Sol Ring", "Arcane Signet", "Mind Stone", "Fellwar Stone", "Thought Vessel",
  "Wayfarer's Bauble", "Fire Diamond", "Ruby Medallion", "Worn Powerstone",
  "Everflowing Chalice", "Hedron Archive", "Thran Dynamo", "Gilded Lotus",
  "Solemn Simulacrum", "Burnished Hart", "Commander's Sphere", "Myriad Landscape",
  "Dockside Extortionist", "Seething Song", "Pyretic Ritual", "Mana Geyser",
  "Treasonous Ogre", "Ornithopter of Paradise", "Coalition Relic", "Prismatic Lens",
];
// The exact name-substring junk that used to top the "ramp" query.
const KNOWN_JUNK = ["Rampaging Raptor", "Knight Rampager", "Rampaging Monument"];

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
  const { user, email } = await createTestUser(clerk, { label: "taghint" });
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
    await page.locator('input[placeholder="Deck name"]').fill("TagHint Test");
    await page.locator('input[placeholder="Search commanders by name..."]').fill("Krenko, Mob Boss");
    const commanderLabel = page.locator("label").filter({ hasText: /Krenko/i }).first();
    await commanderLabel.waitFor({ state: "visible", timeout: 8000 });
    await commanderLabel.click();
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForFunction((n) => document.body.innerText.includes(n), "TagHint Test", { timeout: 15000 });
    await page.waitForTimeout(500);

    log("Enabling Goop Mode and asking for plain 'ramp'...");
    await sendChat(page, "/goop");
    await page.waitForTimeout(800);
    // Deliberately the short generic phrasing that used to fail.
    await sendChat(page, "show me some ramp");
    await page.screenshot({ path: `${SHOT_DIR}/01-goop-ramp-grid.png`, fullPage: true });

    const bodyText = await page.locator("main").innerText().catch(async () => page.locator("body").innerText());
    const cardImages = await page.locator("img[src*='scryfall']").count();
    const suggestedNames = await page
      .locator("img[src*='scryfall']")
      .evaluateAll((els) => els.map((el) => el.getAttribute("alt") ?? ""));
    const rampHits = KNOWN_RAMP.filter((n) => suggestedNames.some((s) => s.includes(n)));
    const junkHits = KNOWN_JUNK.filter((n) => suggestedNames.some((s) => s.includes(n)));
    const taggedReasons = bodyText.match(/Tagged "[a-z-]+"/g) ?? [];
    const playRateReasons = bodyText.match(/Played in \d+% of Krenko decks/g) ?? [];

    checks.push({
      step: "goop-grid-rendered-cards",
      pass: cardImages >= 1,
      detail: `${cardImages} scryfall card images; names: ${suggestedNames.join(", ")}`,
    });
    checks.push({
      step: "real-ramp-cards-suggested",
      pass: rampHits.length >= 2,
      detail: `${rampHits.length} known ramp staples in grid: ${rampHits.join(", ")}`,
    });
    checks.push({
      step: "no-name-substring-junk",
      pass: junkHits.length === 0,
      detail: junkHits.length ? `junk present: ${junkHits.join(", ")}` : "none of the old Rampaging* junk",
    });
    checks.push({
      step: "reasons-cite-signal",
      // Play-rate outranks tag in reason priority, so either counts as
      // proof a non-bare-similarity signal fired for at least one card.
      pass: taggedReasons.length + playRateReasons.length >= 1,
      detail: `tag reasons: ${taggedReasons.length} (${taggedReasons.slice(0, 3).join(", ")}); play-rate reasons: ${playRateReasons.length}`,
    });
    checks.push({
      step: "no-console-errors",
      pass: consoleErrors.length === 0,
      detail: JSON.stringify(consoleErrors),
    });

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}  ${c.detail}`);
    }
    fs.writeFileSync(
      `${SHOT_DIR}/results.json`,
      JSON.stringify({ suggestedNames, rampHits, junkHits, taggedReasons, playRateReasons, checks, consoleErrors }, null, 2),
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
