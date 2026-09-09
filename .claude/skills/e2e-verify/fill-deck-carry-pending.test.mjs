// Mid-session replay: the user has an UNAPPROVED proposal pending and then
// says "finish the deck". In test 1 this silently destroyed the pending
// batch (supersede). fill-deck must instead carry the pending adds forward
// into its one big proposal and still land on exactly 100.
//
// Usage (from repo root, dev server already running):
//   set -a && source .env.local && set +a
//   node .claude/skills/e2e-verify/fill-deck-carry-pending.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "fill-deck-carry");
const VIEWPORT = { width: 1280, height: 900 };
const DECK_NAME = "Carry Test";
const COMMANDER_QUERY = "Krenko, Mob Boss";
// In Krenko's mono-R identity, definitely resolvable, definitely not
// auto-picked as top synergy basics.
const SEED_CARDS = ["Sol Ring", "Arcane Signet", "Goblin Chieftain"];

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

async function waitForResponseSettled(page, timeoutMs = 240000) {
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

  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "fillcarry" });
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
    await page.waitForTimeout(3000);

    log("Creating Krenko deck...");
    await page.locator("aside select").first().selectOption("__new__");
    await page.locator('input[placeholder="Deck name"]').fill(DECK_NAME);
    await page.locator('input[placeholder="Search commanders by name..."]').fill(COMMANDER_QUERY);
    const commanderLabel = page.locator("label").filter({ hasText: /Krenko/i }).first();
    await commanderLabel.waitFor({ state: "visible", timeout: 8000 });
    await commanderLabel.click();
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForFunction((name) => document.body.innerText.includes(name), DECK_NAME, { timeout: 15000 });
    await page.waitForTimeout(500);

    const { rows: deckRows } = await db.query(
      `SELECT id FROM mta_decks WHERE owner_user_id = $1 AND name = $2`,
      [user.id, DECK_NAME],
    );
    if (deckRows.length !== 1) throw new Error(`expected 1 deck named ${DECK_NAME}, got ${deckRows.length}`);
    const deckId = deckRows[0].id;
    log("Deck id:", deckId);

    // --- Turn 1: a small specific proposal, deliberately left unapproved ---
    log("Proposing 3 specific cards (leaving them unapproved)...");
    await sendChat(page, `propose adding exactly these three cards: ${SEED_CARDS.join(", ")}`);
    await page.screenshot({ path: `${SHOT_DIR}/00-seed-proposal.png`, fullPage: true });

    const { rows: seedPending } = await db.query(
      `SELECT id, adds FROM mta_deck_change_proposals WHERE deck_id = $1 AND status = 'pending'`,
      [deckId],
    );
    const seedAddIds = seedPending.length === 1 ? seedPending[0].adds.map((e) => e.cardId) : [];
    checks.push({
      step: "seed-proposal-pending-with-3-adds",
      pass: seedPending.length === 1 && seedAddIds.length === 3,
      detail: `pending: ${seedPending.length}, adds: ${seedAddIds.length}`,
    });

    // --- Turn 2: finish the deck WITHOUT approving the seed proposal ---
    log('Sending "finish the deck" with the seed proposal still pending...');
    await sendChat(page, "now finish the deck, fill it all the way to 100");
    await page.screenshot({ path: `${SHOT_DIR}/01-fill-reply.png`, fullPage: true });

    const { rows: fillPending } = await db.query(
      `SELECT id, adds, removes FROM mta_deck_change_proposals WHERE deck_id = $1 AND status = 'pending'`,
      [deckId],
    );
    checks.push({
      step: "exactly-one-pending-after-fill",
      pass: fillPending.length === 1,
      detail: `pending proposals: ${fillPending.length}`,
    });

    const fillAddIds = new Set(fillPending.length === 1 ? fillPending[0].adds.map((e) => e.cardId) : []);
    const carriedAll = seedAddIds.length > 0 && seedAddIds.every((id) => fillAddIds.has(id));
    checks.push({
      step: "seed-adds-carried-into-fill-proposal",
      pass: carriedAll,
      detail: `seed ids in fill proposal: ${seedAddIds.filter((id) => fillAddIds.has(id)).length}/${seedAddIds.length}`,
    });

    const { rows: sizeRows } = await db.query(
      `SELECT COALESCE(SUM(qty), 0)::int AS n FROM mta_deck_cards WHERE deck_id = $1`,
      [deckId],
    );
    const addQty = fillPending.length === 1
      ? fillPending[0].adds.reduce((s, e) => s + (e.qty ?? 1), 0)
      : 0;
    const sizeIfApproved = sizeRows[0].n + addQty;
    checks.push({
      step: "fill-proposal-reaches-exactly-100",
      pass: sizeIfApproved === 100,
      detail: `deck ${sizeRows[0].n} + adds ${addQty} -> ${sizeIfApproved}`,
    });

    // Phrasing: it's a proposal, not a done deal.
    const replyText = await page
      .locator('xpath=//div[normalize-space(text())="Deck Agent"]/..')
      .last()
      .innerText()
      .catch(() => "");
    checks.push({
      step: "reply-says-proposed-not-done",
      pass: /propos/i.test(replyText),
      detail: replyText.slice(0, 200).replace(/\n/g, " "),
    });

    // --- Approve and verify the final state ---
    const approveBtn = page.getByRole("button", { name: "Approve" }).last();
    const approveVisible = await approveBtn.isVisible().catch(() => false);
    if (approveVisible) {
      log("Clicking Approve...");
      await approveBtn.click();
      await page.locator("text=✓ Approved").first().waitFor({ state: "visible", timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(2000);
    }
    await page.screenshot({ path: `${SHOT_DIR}/02-approved.png`, fullPage: true });

    const { rows: finalRows } = await db.query(
      `SELECT COALESCE(SUM(qty), 0)::int AS n FROM mta_deck_cards WHERE deck_id = $1`,
      [deckId],
    );
    checks.push({
      step: "deck-is-exactly-100-after-approve",
      pass: finalRows[0].n === 100,
      detail: `final deck size: ${finalRows[0].n}`,
    });

    const { rows: seedInDeck } = await db.query(
      `SELECT count(*)::int AS n FROM mta_deck_cards WHERE deck_id = $1 AND card_id = ANY($2::text[])`,
      [deckId, seedAddIds],
    );
    checks.push({
      step: "seed-cards-landed-in-deck",
      pass: seedInDeck[0].n === seedAddIds.length,
      detail: `${seedInDeck[0].n}/${seedAddIds.length} seed cards present after approve`,
    });

    const errorBanner = await page.locator("text=/^Error:/").count();
    const failedToolChips = await page.locator("text=✗ error").count();
    checks.push({
      step: "no-error-banners-or-console-errors",
      pass: errorBanner === 0 && failedToolChips === 0 && consoleErrors.length === 0,
      detail: JSON.stringify({ errorBanner, failedToolChips, consoleErrors: consoleErrors.slice(0, 5) }),
    });

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}  ${c.detail ?? ""}`);
    }
    fs.writeFileSync(
      `${SHOT_DIR}/results.json`,
      JSON.stringify({ deckId, checks, consoleErrors }, null, 2),
    );
    log(allPass ? "\nALL CHECKS PASSED" : "\nSOME CHECKS FAILED");

    await browser.close();
    if (!allPass) process.exitCode = 1;
  } finally {
    if (browser && browser.isConnected()) await browser.close().catch(() => {});
    await deleteTestUser(clerk, user.id);
    await db.end().catch(() => {});
    log("Cleaned up test user");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
