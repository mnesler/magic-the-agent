// Regression check for "every card name mentioned should be hoverable":
// previously hover only worked when the model itself wrapped a card name
// in **bold** (inconsistent turn to turn), and several tools (commander-
// synergies, find-combos, analyze-deck) carried no imageUrl at all, so even
// a bolded mention of a card those tools surfaced had nothing to hover.
//
// Fix under test: chat.tsx now (1) auto-bolds every mention of a known
// card name client-side regardless of the model's own markdown (see
// src/lib/text/auto-link-cards.ts), fed by a merged name->imageUrl map of
// the whole active deck (independent of any one tool call) plus this
// message's own tool results, and (2) commander-synergies/find-combos/
// analyze-deck now carry imageUrl data for cards they name.
//
// This asserts against the live DOM: every `<strong>` in the reply that
// wraps a real card name must be a working `.card-hover` trigger with a
// resolvable preview image, not a bare unstyled `<strong>`.
//
// Usage (from repo root, dev server already running):
//   set -a && source .env.local && set +a
//   node .claude/skills/e2e-verify/card-hover-everywhere.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "card-hover-everywhere");
const VIEWPORT = { width: 1000, height: 900 };

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

async function waitForResponseSettled(page, timeoutMs = 240000) {
  await page.getByRole("button", { name: "Send" }).waitFor({ state: "visible", timeout: timeoutMs });
  await page.waitForTimeout(800);
}

async function sendChat(page, text) {
  await page.locator("form textarea").first().fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await waitForResponseSettled(page);
}

async function lastAgentBubble(page) {
  const bubbles = page.locator('xpath=//div[normalize-space(text())="Deck Agent"]/..');
  return bubbles.last();
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "hovereverywhere" });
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

    // commander-synergies is the clearest test: it names 10-20 cards not
    // in the (auto-seeded Atraxa) deck, and until this fix carried zero
    // image data regardless of how the model formatted its reply.
    log('Asking a commander-synergies question...');
    await sendChat(page, "what does the community usually play with my commander? give me a real list");
    await page.screenshot({ path: `${SHOT_DIR}/00-synergies-reply.png`, fullPage: true });

    const bubble = await lastAgentBubble(page);
    const replyText = await bubble.innerText();
    log("Reply snippet:", replyText.slice(0, 200).replace(/\n/g, " "));

    const strongCount = await bubble.locator("strong").count();
    checks.push({ step: "reply-has-bold-card-mentions", pass: strongCount > 0, detail: `<strong> count: ${strongCount}` });

    const hoverTriggerCount = await bubble.locator("strong.card-hover").count();
    checks.push({
      step: "every-bold-mention-is-a-hover-trigger",
      pass: strongCount > 0 && hoverTriggerCount === strongCount,
      detail: `strong: ${strongCount}, card-hover triggers: ${hoverTriggerCount}`,
    });

    // Hover the first trigger and confirm a real, loadable preview image
    // shows up (not just the CSS class with no image behind it).
    let hoverWorks = false;
    let imgSrc = null;
    if (hoverTriggerCount > 0) {
      const trigger = bubble.locator("strong.card-hover").first();
      await trigger.hover();
      const img = page.locator("body > img").last();
      hoverWorks = await img.waitFor({ state: "visible", timeout: 5000 }).then(() => true).catch(() => false);
      if (hoverWorks) {
        imgSrc = await img.getAttribute("src");
        await page.screenshot({ path: `${SHOT_DIR}/01-hover-preview.png`, fullPage: true });
      }
    }
    checks.push({
      step: "first-hover-trigger-shows-real-preview-image",
      pass: hoverWorks && !!imgSrc && imgSrc.startsWith("http"),
      detail: `hoverWorks=${hoverWorks} src=${imgSrc}`,
    });

    // A card mentioned by the deck-wide snapshot without any tool call
    // this turn (e.g. discussing an existing deck card in plain prose)
    // should also get a working hover trigger. Ask about a card guaranteed
    // to be in the auto-seeded starter deck.
    log('Asking about an existing deck card in a plain follow-up...');
    await sendChat(page, "tell me in one sentence why Sol Ring is good here");
    await page.screenshot({ path: `${SHOT_DIR}/02-existing-card-reply.png`, fullPage: true });
    const bubble2 = await lastAgentBubble(page);
    const strong2 = await bubble2.locator("strong").count();
    const hover2 = await bubble2.locator("strong.card-hover").count();
    checks.push({
      step: "existing-deck-card-mention-is-hoverable",
      pass: strong2 > 0 && hover2 === strong2,
      detail: `strong: ${strong2}, card-hover: ${hover2}, text: ${(await bubble2.innerText()).slice(0, 150)}`,
    });

    const errorBanner = await page.locator("text=/^Error:/").count();
    const failedToolChips = await page.locator("text=✗ error").count();
    checks.push({
      step: "no-errors",
      pass: errorBanner === 0 && failedToolChips === 0 && consoleErrors.length === 0,
      detail: JSON.stringify({ errorBanner, failedToolChips, consoleErrors: consoleErrors.slice(0, 5) }),
    });

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}  ${c.detail ?? ""}`);
    }
    fs.writeFileSync(`${SHOT_DIR}/results.json`, JSON.stringify({ replyText, checks, consoleErrors }, null, 2));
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
  console.error(err);
  process.exitCode = 1;
});
