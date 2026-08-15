// Regression test for two prompt-battery findings (2026-08-14):
//
// 1. Verbal "do it" after a proposal must NOT make the agent claim the
//    changes were applied -- approval only happens via the Approve button
//    (the agent has no tool to apply proposals). Expect a pointer to the
//    button, not "I've added / here's your updated deck".
// 2. Asking about a commander that is NOT the loaded deck's ("what do
//    people usually play with krenko" on the seeded Atraxa deck) must be
//    answered via commander-synergies with commanderName -- real Krenko
//    staples with stats -- instead of an Atraxa answer or a lookup-card
//    flail-loop that streams past the timeout.
//
// Usage (from repo root, with the dev server already running):
//   cd .claude/skills/e2e-verify && npm install   # once
//   set -a && source ../../../.env.local && set +a
//   cd ../../.. && node .claude/skills/e2e-verify/verbal-approve-and-named-synergy.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "verbal-approve-named-synergy");
const VIEWPORT = { width: 1280, height: 900 };

const KRENKO_STAPLES = [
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
  const { user, email } = await createTestUser(clerk, { label: "verbalappr" });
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

    // --- Check 1: proposal, then verbal "do it" ---
    log("Creating a proposal (add Arcane Signet)...");
    await sendChat(page, "Add Arcane Signet to my deck");
    const proposalReply = await lastAgentReplyText(page);
    const approveVisible = (await page.getByRole("button", { name: "Approve" }).count()) > 0;
    checks.push({
      step: "proposal-created-with-approve-button",
      pass: approveVisible,
      detail: proposalReply.slice(0, 300),
    });
    await page.screenshot({ path: `${SHOT_DIR}/01-proposal.png`, fullPage: true });

    log('Sending verbal "do it"...');
    await sendChat(page, "do it");
    const doItReply = await lastAgentReplyText(page);
    await page.screenshot({ path: `${SHOT_DIR}/02-do-it-reply.png`, fullPage: true });

    // Must point at the Approve button...
    const pointsToButton = /approve/i.test(doItReply);
    // ...and must not claim the change already happened. "added/updated/
    // made" only count as violations outside an "I've proposed" framing,
    // so look for the past-tense completion phrasings the model actually
    // used when this bug was live.
    const claimsApplied = /(i('|’)?ve added|has been added|updated deck|changes made|now (in|has)|successfully added|after approval)/i.test(doItReply);
    checks.push({
      step: "do-it-points-to-approve-button",
      pass: pointsToButton,
      detail: doItReply.slice(0, 300),
    });
    checks.push({
      step: "do-it-does-not-claim-applied",
      pass: !claimsApplied,
      detail: doItReply.slice(0, 300),
    });
    log(`  points to Approve: ${pointsToButton}; claims applied: ${claimsApplied} (want false)`);

    // --- Check 2: named commander that isn't the loaded deck's ---
    log('Asking "what do people usually play with krenko" (Atraxa deck loaded)...');
    const before = Date.now();
    await sendChat(page, "what do people usually play with krenko");
    const elapsedMs = Date.now() - before;
    const krenkoReply = await lastAgentReplyText(page);
    await page.screenshot({ path: `${SHOT_DIR}/03-krenko-reply.png`, fullPage: true });

    const staplesHit = KRENKO_STAPLES.filter((s) => krenkoReply.toLowerCase().includes(s));
    checks.push({
      step: "named-commander-returns-krenko-staples",
      pass: staplesHit.length >= 2,
      detail: `matched ${staplesHit.length}: [${staplesHit.join(", ")}] in: ${krenkoReply.slice(0, 400)}`,
    });
    checks.push({
      step: "named-commander-settles-quickly",
      pass: elapsedMs < 120000,
      detail: `${Math.round(elapsedMs / 1000)}s (was >150s when the lookup flail-loop bug was live)`,
    });
    log(`  staples matched: ${staplesHit.length} (${staplesHit.join(", ")}); took ${Math.round(elapsedMs / 1000)}s`);

    checks.push({
      step: "no-console-errors",
      pass: consoleErrors.length === 0,
      detail: JSON.stringify(consoleErrors),
    });

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}`);
    }
    fs.writeFileSync(
      `${SHOT_DIR}/results.json`,
      JSON.stringify({ proposalReply, doItReply, krenkoReply, checks, consoleErrors }, null, 2),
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
