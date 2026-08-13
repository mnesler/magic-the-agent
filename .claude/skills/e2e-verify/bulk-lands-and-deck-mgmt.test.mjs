// E2E: the agent's full deck control — create a deck from chat, bulk-add
// lands with quantities through one proposal, approve it, and delete the
// deck with the two-step confirmation gate.
//
// Asserts the whole new pipeline: create-deck tool + client refresh
// (sidebar learns about agent-side mutations), name+qty proposals
// ("add 40 lands" as ONE propose-deck-changes call), qty rendering in the
// proposal diff and the deck panel, approve summing quantities, and
// delete-deck refusing to act without explicit confirmation.
//
// Usage (from repo root, with the dev server already running):
//   cd .claude/skills/e2e-verify && npm install   # once
//   set -a && source ../../../.env.local && set +a
//   cd ../../.. && node .claude/skills/e2e-verify/bulk-lands-and-deck-mgmt.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "bulk-lands");
const VIEWPORT = { width: 1280, height: 900 };

const DECK_NAME = "Land Test";
// Mono-red so "a reasonable distribution for the commander colors" has an
// unambiguous right answer (all Mountains) regardless of model whims.
const COMMANDER = "Krenko, Mob Boss";

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

async function waitForResponseSettled(page, timeoutMs = 150000) {
  await page.getByRole("button", { name: "Send" }).waitFor({ state: "visible", timeout: timeoutMs });
  await page.waitForTimeout(500);
}

async function sendChat(page, text) {
  const input = page.locator("form textarea").first();
  // The textarea stays enabled mid-stream; the Send button (swapped for
  // Stop while streaming) is the "ready to submit" signal.
  await page
    .getByRole("button", { name: "Send" })
    .waitFor({ state: "visible", timeout: 30000 });
  await input.fill(text);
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

// The deck switcher <select> lists every deck; its options are the source
// of truth for "does deck X still exist" from the UI's point of view.
async function switcherHasDeck(page, name) {
  const options = await page.locator("select option").allInnerTexts().catch(() => []);
  return options.some((o) => o.includes(name));
}

// Sum the copies in the proposal card's diff rows: each row reads like
// "+ 40x Mountain" (or "+ Sol Ring" for a single copy).
async function proposalAddTotals(page) {
  const cards = page.locator(".proposal-card-in");
  const n = await cards.count();
  if (n === 0) return { rows: 0, total: 0, qtyBadges: 0 };
  const text = await cards.nth(n - 1).innerText();
  const rows = [...text.matchAll(/^\+\s*(?:(\d+)x\s*)?(.+)$/gm)];
  let total = 0;
  let qtyBadges = 0;
  for (const m of rows) {
    const qty = m[1] ? parseInt(m[1], 10) : 1;
    total += qty;
    if (m[1]) qtyBadges++;
  }
  return { rows: rows.length, total, qtyBadges };
}

// The panel heading renders text-transform: uppercase, so innerText comes
// back as "CARDS (N)" -- match case-insensitively.
async function panelCardCount(page) {
  const m = (await page.locator("aside").innerText().catch(() => "")).match(/Cards \((\d+)\)/i);
  return m ? parseInt(m[1], 10) : null;
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "bulklands" });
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
    await page.waitForTimeout(3000); // deck auto-seed

    // --- 1. Create a deck from chat ---
    log("Creating deck via chat...");
    await sendChat(page, `Create a new deck called ${DECK_NAME} with ${COMMANDER} as the commander`);
    await page.waitForTimeout(1500); // panel refresh after tool result
    await page.screenshot({ path: `${SHOT_DIR}/01-create-deck.png`, fullPage: true });

    const created = await switcherHasDeck(page, DECK_NAME);
    const panelShowsDeck = (await page.locator("aside").innerText().catch(() => "")).includes(DECK_NAME);
    checks.push({
      step: "create-deck-via-chat-appears-in-panel",
      pass: created && panelShowsDeck,
      detail: `switcher: ${created}, panel: ${panelShowsDeck}`,
    });

    // --- 2. Bulk-add 40 lands, one proposal ---
    log("Requesting 40 lands...");
    await sendChat(page, "Just add all the lands, 40 total, in a reasonable distribution for the commander colors");
    await page.screenshot({ path: `${SHOT_DIR}/02-lands-proposal.png`, fullPage: true });

    const { rows, total, qtyBadges } = await proposalAddTotals(page);
    log(`  proposal rows: ${rows}, total adds: ${total}, qty badges: ${qtyBadges}`);
    checks.push({
      step: "lands-proposal-rendered-with-quantities",
      pass: rows >= 1 && qtyBadges >= 1 && total >= 30 && total <= 45,
      detail: `rows=${rows} total=${total} qtyBadges=${qtyBadges}`,
    });

    // --- 3. Approve and verify the panel sums quantities ---
    const approve = page.getByRole("button", { name: /^Approve/ }).last();
    const hasApprove = await approve.isVisible().catch(() => false);
    if (hasApprove) {
      log("Approving...");
      await approve.click();
      // Panel refetch after approve.
      await page.waitForFunction(
        () => /Cards \(\d+\)/.test(document.querySelector("aside")?.innerText ?? ""),
        { timeout: 15000 },
      ).catch(() => {});
      await page.waitForTimeout(1500);
    }
    await page.screenshot({ path: `${SHOT_DIR}/03-approved.png`, fullPage: true });

    const count = await panelCardCount(page);
    const asideText = await page.locator("aside").innerText().catch(() => "");
    // The qty badge and card name are separate inline spans -- innerText
    // concatenates them with no space ("40xMountain"), so no trailing \b.
    const panelHasQtyBadge = /\b\d+x/.test(asideText);
    log(`  panel card count: ${count}, qty badge visible: ${panelHasQtyBadge}`);
    checks.push({
      step: "approve-lands-panel-shows-summed-count",
      pass: hasApprove && count !== null && count >= 30 && panelHasQtyBadge,
      detail: `approveVisible=${hasApprove} count=${count} qtyBadge=${panelHasQtyBadge}`,
    });

    // --- 4. Delete requires confirmation ---
    log("Asking to delete (expect a confirmation question, no deletion)...");
    await sendChat(page, "delete this deck");
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${SHOT_DIR}/04-delete-ask.png`, fullPage: true });

    const stillThere = await switcherHasDeck(page, DECK_NAME);
    const askReply = await lastAgentReplyText(page);
    const asksConfirmation = /confirm|sure|really|certain/i.test(askReply);
    checks.push({
      step: "delete-first-ask-does-not-delete",
      pass: stillThere && asksConfirmation,
      detail: `deckStillExists=${stillThere} reply=${askReply.slice(0, 200)}`,
    });

    log("Confirming deletion...");
    await sendChat(page, "yes, delete it");
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${SHOT_DIR}/05-delete-confirmed.png`, fullPage: true });

    const goneFromSwitcher = !(await switcherHasDeck(page, DECK_NAME));
    const fellBack = (await page.locator("aside").innerText().catch(() => "")).includes("My First Deck");
    checks.push({
      step: "delete-after-confirmation-removes-deck-and-falls-back",
      pass: goneFromSwitcher && fellBack,
      detail: `gone=${goneFromSwitcher} fellBackToSeedDeck=${fellBack}`,
    });

    const errorBanner = await page.locator("text=/^Error:/").count();
    const failedToolChips = await page.locator("text=✗ error").count();
    checks.push({
      step: "no-error-banners-or-console-errors",
      pass: errorBanner === 0 && failedToolChips === 0 && consoleErrors.length === 0,
      detail: JSON.stringify({ errorBanner, failedToolChips, consoleErrors }),
    });

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}`);
    }
    fs.writeFileSync(
      `${SHOT_DIR}/results.json`,
      JSON.stringify({ checks, consoleErrors }, null, 2),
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
