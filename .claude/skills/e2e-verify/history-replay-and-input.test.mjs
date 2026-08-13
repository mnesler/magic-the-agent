// Verifies the chat-UX overhaul:
//   1. Chat history replays after a page reload (new /api/chat/history +
//      useChat hydration) -- previously the agent remembered the thread but
//      the user saw an empty chat.
//   2. The chat input is a textarea: multi-line values survive (pasted
//      decklists keep newlines) and plain Enter still sends.
//   3. Proposal cards still render, Approve applies the change, and after a
//      reload the replayed card shows its resolved state instead of
//      re-offering Approve.
//
// Usage (from repo root, with the dev server already running):
//   cd .claude/skills/e2e-verify && npm install   # once
//   set -a && source ../../../.env.local && set +a
//   cd ../../.. && node .claude/skills/e2e-verify/history-replay-and-input.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "history-replay");
const VIEWPORT = { width: 1280, height: 900 };

// White card, in Atraxa's (seed deck) color identity, not in the seed list.
const PROPOSAL_CARD = "Swords to Plowshares";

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

// Sends via keyboard Enter (not the Send button) -- that's part of what we
// are verifying about the new textarea input.
async function sendChatViaEnter(page, text) {
  const box = page.locator("form textarea").first();
  await box.fill(text);
  await box.press("Enter");
  await waitForResponseSettled(page);
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "histreplay" });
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
    await page.waitForTimeout(3000); // let the deck panel auto-seed settle

    // --- Check: chat input is a textarea and holds multi-line values ---
    const textareaCount = await page.locator("form textarea").count();
    checks.push({ step: "chat-input-is-textarea", pass: textareaCount === 1, detail: `form textarea count: ${textareaCount}` });

    const box = page.locator("form textarea").first();
    await box.fill("1 Sol Ring\n1 Arcane Signet\n1 Command Tower");
    const value = await box.inputValue();
    const rows = await box.getAttribute("rows");
    const keepsNewlines = value.split("\n").length === 3;
    const grows = Number(rows) === 3;
    checks.push({
      step: "textarea-keeps-newlines-and-grows",
      pass: keepsNewlines && grows,
      detail: `value lines: ${value.split("\n").length}, rows attr: ${rows}`,
    });
    await box.fill("");
    await page.screenshot({ path: `${SHOT_DIR}/00-loaded.png`, fullPage: true });

    // --- Turn 1: plain question, sent via Enter key ---
    log("Turn 1: asking about the deck (Enter to send)...");
    await sendChatViaEnter(page, "What's in my deck?");
    const replyBeforeReload = await lastAgentReplyText(page);
    checks.push({
      step: "enter-key-sends-and-agent-replies",
      pass: replyBeforeReload.length > 0,
      detail: replyBeforeReload.slice(0, 200),
    });
    await page.screenshot({ path: `${SHOT_DIR}/01-first-reply.png`, fullPage: true });

    // --- Reload: history must replay ---
    log("Reloading page to test history replay...");
    await page.reload({ waitUntil: "networkidle" });
    // History fetch happens after mount; poll for the replayed user message.
    const historyVisible = await page
      .waitForFunction(
        () => document.body.innerText.includes("What's in my deck?"),
        { timeout: 20000 },
      )
      .then(() => true)
      .catch(() => false);
    const emptyStateVisible = (await page.locator("text=Ask about your loaded Commander deck").count()) > 0;
    const replayedAgentReply = await lastAgentReplyText(page);
    checks.push({
      step: "history-replays-after-reload",
      pass: historyVisible && !emptyStateVisible && replayedAgentReply.length > 0,
      detail: `userMsgVisible: ${historyVisible}, emptyState: ${emptyStateVisible}, agentReply: ${replayedAgentReply.slice(0, 150)}`,
    });
    await page.screenshot({ path: `${SHOT_DIR}/02-after-reload.png`, fullPage: true });

    // --- Turn 2 (post-reload, same thread): proposal flow ---
    log("Turn 2: requesting a proposal...");
    await sendChatViaEnter(page, `Propose adding ${PROPOSAL_CARD} to my deck.`);
    const proposalCardVisible = await page
      .locator("text=/proposed changes/i")
      .first()
      .waitFor({ state: "visible", timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    checks.push({ step: "proposal-card-renders", pass: proposalCardVisible, detail: `proposal card visible: ${proposalCardVisible}` });
    await page.screenshot({ path: `${SHOT_DIR}/03-proposal.png`, fullPage: true });

    let approvedOk = false;
    let cardInSidebar = false;
    if (proposalCardVisible) {
      log("Approving proposal...");
      await page.getByRole("button", { name: /^Approve/ }).first().click();
      approvedOk = await page
        .locator("text=✓ Approved")
        .first()
        .waitFor({ state: "visible", timeout: 15000 })
        .then(() => true)
        .catch(() => false);
      // Sidebar refresh: the approved card should appear in the deck panel.
      cardInSidebar = await page
        .waitForFunction(
          (name) => {
            const aside = document.querySelector("aside");
            return aside ? aside.innerText.toLowerCase().includes(name.toLowerCase()) : false;
          },
          PROPOSAL_CARD,
          { timeout: 15000 },
        )
        .then(() => true)
        .catch(() => false);
    }
    checks.push({ step: "approve-succeeds", pass: approvedOk, detail: `approved badge: ${approvedOk}` });
    checks.push({ step: "approved-card-lands-in-sidebar", pass: cardInSidebar, detail: `${PROPOSAL_CARD} in aside: ${cardInSidebar}` });
    await page.screenshot({ path: `${SHOT_DIR}/04-approved.png`, fullPage: true });

    // --- Reload again: replayed proposal card must show resolved state ---
    log("Reloading again to test replayed proposal state...");
    await page.reload({ waitUntil: "networkidle" });
    const replayedResolved = await page
      .locator("text=✓ Approved")
      .first()
      .waitFor({ state: "visible", timeout: 20000 })
      .then(() => true)
      .catch(() => false);
    const approveButtonsAfterReload = await page.getByRole("button", { name: /^Approve$/ }).count();
    checks.push({
      step: "replayed-proposal-shows-approved-not-pending",
      pass: replayedResolved && approveButtonsAfterReload === 0,
      detail: `approved badge: ${replayedResolved}, live Approve buttons: ${approveButtonsAfterReload}`,
    });
    await page.screenshot({ path: `${SHOT_DIR}/05-replayed-proposal.png`, fullPage: true });

    const err = await checkForErrors(page, consoleErrors);
    const noErrors = err.errorBanner === 0 && err.failedToolChips === 0 && consoleErrors.length === 0;
    checks.push({ step: "no-error-banners-or-console-errors", pass: noErrors, detail: JSON.stringify({ err, consoleErrors: consoleErrors.slice(0, 5) }) });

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
