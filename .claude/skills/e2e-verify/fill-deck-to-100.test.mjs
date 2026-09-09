// Replay of the "test 1" session's failure mode: a user with a fresh
// commander deck says "finish this deck" and the agent must produce ONE
// proposal that fills it to exactly 100 legal, non-duplicate cards --
// instead of the observed 16-proposal, dupe-riddled, miscounted crawl.
//
// Exercises the fill-deck tool + system-prompt deck-size ledger + the
// same-turn supersede guard, end to end through the real chat UI:
//   1. create an Animar, Soul of Elements deck (same commander as test 1)
//   2. "lets finish this deck..." -> expect one approvable proposal whose
//      sizeIfApproved is exactly 100 (verified in the DB, not the prose)
//   3. click Approve -> deck must be exactly 100 in the DB, no singleton
//      dupes possible (UNIQUE constraint + qty check)
//   4. "add 5 more cards" -> agent must refuse (deck full), create NO new
//      proposal, and not miscount
//
// Usage (from repo root, dev server already running):
//   set -a && source .env.local && set +a
//   node .claude/skills/e2e-verify/fill-deck-to-100.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "fill-deck");
const VIEWPORT = { width: 1280, height: 900 };
const DECK_NAME = "Fill Test";
const COMMANDER_QUERY = "Animar, Soul of Elements";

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

  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "filldeck" });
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

    // --- Create the Animar deck (replicates test 1's starting point) ---
    log("Creating Animar deck...");
    await page.locator("aside select").first().selectOption("__new__");
    await page.locator('input[placeholder="Deck name"]').fill(DECK_NAME);
    await page.locator('input[placeholder="Search commanders by name..."]').fill(COMMANDER_QUERY);
    const commanderLabel = page.locator("label").filter({ hasText: /Animar/i }).first();
    await commanderLabel.waitFor({ state: "visible", timeout: 8000 });
    await commanderLabel.click();
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForFunction((name) => document.body.innerText.includes(name), DECK_NAME, { timeout: 15000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOT_DIR}/00-deck-created.png`, fullPage: true });

    const { rows: deckRows } = await db.query(
      `SELECT id FROM mta_decks WHERE owner_user_id = $1 AND name = $2`,
      [user.id, DECK_NAME],
    );
    if (deckRows.length !== 1) throw new Error(`expected 1 deck named ${DECK_NAME}, got ${deckRows.length}`);
    const deckId = deckRows[0].id;
    log("Deck id:", deckId);

    const deckSize = async () => {
      const { rows } = await db.query(
        `SELECT COALESCE(SUM(qty), 0)::int AS n FROM mta_deck_cards WHERE deck_id = $1`,
        [deckId],
      );
      return rows[0].n; // includes the commander row (qty 1)
    };

    // --- Turn 1: the brass ring ---
    log('Sending "finish this deck"...');
    await sendChat(
      page,
      "lets finish this deck. fill it to 100 with high synergy cards and combo pieces, no holds barred",
    );
    await page.screenshot({ path: `${SHOT_DIR}/01-fill-reply.png`, fullPage: true });
    const fillReply = await lastAgentReplyText(page);
    log("Fill reply snippet:", fillReply.slice(0, 200).replace(/\n/g, " "));

    // The DB, not the prose, is the source of truth for what was proposed.
    const { rows: pendingRows } = await db.query(
      `SELECT id, adds, removes FROM mta_deck_change_proposals WHERE deck_id = $1 AND status = 'pending'`,
      [deckId],
    );
    checks.push({
      step: "exactly-one-pending-proposal",
      pass: pendingRows.length === 1,
      detail: `pending proposals: ${pendingRows.length}`,
    });

    const sizeBefore = await deckSize();
    const addQty = pendingRows.length === 1
      ? pendingRows[0].adds.reduce((s, e) => s + (e.qty ?? 1), 0)
      : 0;
    const removeQty = pendingRows.length === 1
      ? pendingRows[0].removes.reduce((s, e) => s + (e.qty ?? 1), 0)
      : 0;
    const sizeIfApproved = sizeBefore + addQty - removeQty;
    checks.push({
      step: "proposal-fills-to-exactly-100",
      pass: sizeIfApproved === 100,
      detail: `deck now ${sizeBefore}, proposal adds ${addQty} removes ${removeQty} -> ${sizeIfApproved}`,
    });

    // No duplicate cardIds within the proposal itself.
    const addIds = pendingRows.length === 1 ? pendingRows[0].adds.map((e) => e.cardId) : [];
    checks.push({
      step: "proposal-has-no-duplicate-cards",
      pass: new Set(addIds).size === addIds.length,
      detail: `${addIds.length} adds, ${new Set(addIds).size} unique`,
    });

    // An Approve button must be visible on the rendered proposal card.
    const approveBtn = page.getByRole("button", { name: "Approve" }).last();
    const approveVisible = await approveBtn.isVisible().catch(() => false);
    checks.push({ step: "approve-button-rendered", pass: approveVisible, detail: `visible: ${approveVisible}` });

    // --- Approve it ---
    if (approveVisible) {
      log("Clicking Approve...");
      await approveBtn.click();
      await page.locator("text=✓ Approved").first().waitFor({ state: "visible", timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(2000);
      await page.screenshot({ path: `${SHOT_DIR}/02-approved.png`, fullPage: true });
    }
    const sizeAfter = await deckSize();
    checks.push({
      step: "deck-is-exactly-100-after-approve",
      pass: sizeAfter === 100,
      detail: `deck size after approve: ${sizeAfter}`,
    });

    // Singleton legality: no non-basic, non-any-number card may have qty > 1.
    // (UNIQUE(deck_id, card_id) already forbids duplicate rows.)
    const { rows: dupRows } = await db.query(
      `SELECT c.name, dc.qty FROM mta_deck_cards dc
       JOIN mta_cards c ON c.oracle_id = dc.card_id::uuid
       WHERE dc.deck_id = $1 AND dc.qty > 1
         AND c.type_line NOT LIKE 'Basic Land%'
         AND c.oracle_text NOT ILIKE '%any number%'`,
      [deckId],
    );
    checks.push({
      step: "no-illegal-duplicates",
      pass: dupRows.length === 0,
      detail: JSON.stringify(dupRows.slice(0, 5)),
    });

    // --- Turn 2: the deck is full; the agent must say so, not propose ---
    log('Sending "add 5 more cards" (must refuse)...');
    await sendChat(page, "add 5 more cards");
    const fullReply = await lastAgentReplyText(page);
    await page.screenshot({ path: `${SHOT_DIR}/03-full-refusal.png`, fullPage: true });

    const { rows: pendingAfter } = await db.query(
      `SELECT id FROM mta_deck_change_proposals WHERE deck_id = $1 AND status = 'pending'`,
      [deckId],
    );
    checks.push({
      step: "no-new-proposal-when-full",
      pass: pendingAfter.length === 0,
      detail: `pending proposals after refusal turn: ${pendingAfter.length}`,
    });
    checks.push({
      step: "full-reply-mentions-100-or-full",
      pass: /100|full|complete/i.test(fullReply),
      detail: fullReply.slice(0, 300),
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
      JSON.stringify({ deckId, fillReply, fullReply, checks, consoleErrors }, null, 2),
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
