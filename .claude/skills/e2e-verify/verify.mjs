// Template E2E verification script for Magic the Agent.
//
// Copy/edit the CONFIG block below for the thing you're actually verifying
// (a UI tweak, a new tool, a bug fix) -- everything else is boilerplate
// that already works. See SKILL.md for the full writeup of why each piece
// is shaped this way.
//
// Usage:
//   cd .claude/skills/e2e-verify && npm install   # once
//   set -a && source ../../../.env.local && set +a
//   node verify.mjs
//
// Requires the app's dev server already running (see SKILL.md "Starting
// the dev server").
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------
// CONFIG -- edit this block per verification run
// ---------------------------------------------------------------------
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots");
const VIEWPORT = { width: 1280, height: 900 }; // use { width: 430, height: 932 } for a mobile check

// Chat prompts to send in order. Each gets a screenshot named after it and
// an error check. Leave empty to skip straight to UI_CHECKS below (useful
// when you're only verifying static panel rendering, not agent behavior).
const PROMPTS = [
  // { name: "01-list-deck", text: "What's in my deck?" },
];

// Arbitrary extra checks after sign-in (and after PROMPTS, if any) --
// good for verifying a specific component without going through chat at
// all, e.g. a deck-panel rendering change.
async function runUiChecks(page) {
  // Example: close-up of the commander card.
  // const el = page.locator(".commander-card").first();
  // if (await el.count()) await el.screenshot({ path: `${SHOT_DIR}/commander-closeup.png` });
}
// ---------------------------------------------------------------------

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

async function waitForResponseSettled(page, timeoutMs = 150000) {
  // The "Send" button reappears once the assistant finishes streaming
  // (chat.tsx swaps it for "Stop" while a request is in flight). Real
  // OpenRouter latency can legitimately run 60-90s+ -- that is not a bug,
  // don't shorten this timeout to "fix" a slow-but-successful response.
  await page.getByRole("button", { name: "Send" }).waitFor({ state: "visible", timeout: timeoutMs });
  await page.waitForTimeout(500); // let the final paint settle
}

async function checkForErrors(page, consoleErrors) {
  const errorBanner = await page.locator("text=/^Error:/").count();
  const failedToolChips = await page.locator("text=✗ error").count();
  return { errorBanner, failedToolChips, consoleErrorCount: consoleErrors.length };
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "verify" });
  log("Created throwaway user:", user.id, email);

  const results = [];
  try {
    const url = await signInUrl(clerk, user.id, BASE_URL);

    const browser = await chromium.launch();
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

    // Let the deck panel finish its initial fetch/auto-seed before the
    // first screenshot -- it renders empty for a moment on load.
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${SHOT_DIR}/00-initial-load.png`, fullPage: true });
    log("Captured initial load");

    for (const prompt of PROMPTS) {
      log("Sending:", prompt.text);
      await page.locator("form textarea").first().fill(prompt.text);
      await page.getByRole("button", { name: "Send" }).click();
      await waitForResponseSettled(page);
      const check = await checkForErrors(page, consoleErrors);
      await page.screenshot({ path: `${SHOT_DIR}/${prompt.name}.png`, fullPage: true });
      results.push({ prompt: prompt.text, ...check });
      log(`  -> errorBanner=${check.errorBanner} failedToolChips=${check.failedToolChips}`);
    }

    await runUiChecks(page);

    log("\n=== SUMMARY ===");
    for (const r of results) {
      const pass = r.errorBanner === 0 && r.failedToolChips === 0;
      log(`${pass ? "PASS" : "FAIL"}  ${r.prompt}`);
    }
    if (consoleErrors.length) {
      log("Browser console errors seen during run:");
      consoleErrors.forEach((e) => log(" -", e));
    }
    fs.writeFileSync(`${SHOT_DIR}/results.json`, JSON.stringify({ results, consoleErrors }, null, 2));

    await browser.close();
  } finally {
    await deleteTestUser(clerk, user.id);
    log("Cleaned up test user");
  }
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
