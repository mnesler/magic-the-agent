// Verifies the round-2 UX work:
//   1. Thread switcher: threads get titled from their first message, "new
//      thread" starts a fresh conversation WITHOUT a page reload, and
//      switching back to an old thread restores its history.
//   2. Create-deck modal closes on Escape.
//   3. Mobile (430px): chat is full width, the deck panel is an off-canvas
//      drawer opened by the header "☰ Decks" button and closed by the
//      backdrop.
//
// Usage (from repo root, with the dev server already running):
//   set -a && source .env.local && set +a
//   node .claude/skills/e2e-verify/thread-switch-and-mobile.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "thread-mobile");

const THREAD1_PROMPT = "What's in my deck?";
const THREAD2_PROMPT = "What does Sol Ring do?";

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

async function waitForResponseSettled(page, timeoutMs = 150000) {
  await page.getByRole("button", { name: "Send" }).waitFor({ state: "visible", timeout: timeoutMs });
  await page.waitForTimeout(500);
}

async function sendChat(page, text) {
  const box = page.locator("form textarea").first();
  await box.fill(text);
  await box.press("Enter");
  await waitForResponseSettled(page);
}

async function checkForErrors(page, consoleErrors) {
  const errorBanner = await page.locator("text=/Something went wrong:/").count();
  const failedToolChips = await page.locator("text=✗ error").count();
  return { errorBanner, failedToolChips, consoleErrorCount: consoleErrors.length };
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "threadswitch" });
  log("Created throwaway user:", user.id, email);

  const checks = [];
  let browser;
  try {
    const url = await signInUrl(clerk, user.id, BASE_URL);
    browser = await chromium.launch();

    // ---------- Desktop: thread switching + modal Escape ----------
    const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await desktop.newPage();
    const consoleErrors = [];
    page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
    page.on("pageerror", (err) => consoleErrors.push(String(err)));

    log("Signing in via Clerk ticket...");
    // networkidle is unreliable here: a cold dev-server compile of /chat can
    // exceed 30s and dev-mode traffic keeps the network busy. Navigate on
    // domcontentloaded and treat the chat textarea appearing as "loaded".
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.waitForURL(/\/chat/, { timeout: 30000 }).catch(() => {});
    if (!page.url().includes("/chat")) {
      await page.goto(`${BASE_URL}/chat`, { waitUntil: "domcontentloaded", timeout: 90000 });
    }
    await page.locator("form textarea").first().waitFor({ state: "visible", timeout: 90000 });
    await page.waitForTimeout(3000);

    // Marker to prove thread switching never reloads the page.
    await page.evaluate(() => { window.__noReloadMarker = true; });

    log("Turn 1 in thread 1...");
    await sendChat(page, THREAD1_PROMPT);
    await page.screenshot({ path: `${SHOT_DIR}/00-thread1-reply.png`, fullPage: true });

    // Thread switcher should now list thread 1 under its first-message title.
    const threadSelect = page.getByLabel("Conversation");
    const titledOption = await threadSelect
      .locator(`option`, { hasText: THREAD1_PROMPT })
      .first()
      .waitFor({ state: "attached", timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    checks.push({ step: "thread-titled-from-first-message", pass: titledOption, detail: `option titled "${THREAD1_PROMPT}" present: ${titledOption}` });

    log("Starting new thread...");
    await page.getByRole("button", { name: "new thread" }).click();
    // Careful: THREAD1_PROMPT is also an empty-state suggestion chip, so
    // "prompt text gone" is the wrong signal. Empty = the Deck Assistant
    // empty state is up and there are zero message bubbles ("You" labels).
    const emptyAfterNew = await page
      .waitForFunction(
        () => {
          const empty = document.body.innerText.includes("Deck Assistant");
          const bubbles = Array.from(document.querySelectorAll("div")).filter(
            (d) => d.childElementCount === 0 && d.textContent?.trim() === "You",
          ).length;
          return empty && bubbles === 0;
        },
        { timeout: 15000 },
      )
      .then(() => true)
      .catch(() => false);
    checks.push({ step: "new-thread-starts-empty", pass: emptyAfterNew, detail: `empty state after new thread: ${emptyAfterNew}` });

    log("Turn 1 in thread 2...");
    await sendChat(page, THREAD2_PROMPT);
    await page.screenshot({ path: `${SHOT_DIR}/01-thread2-reply.png`, fullPage: true });

    log("Switching back to thread 1...");
    const optionValue = await threadSelect
      .locator("option", { hasText: THREAD1_PROMPT })
      .first()
      .getAttribute("value");
    await threadSelect.selectOption(optionValue);
    const historyRestored = await page
      .waitForFunction(
        (prompt) => document.body.innerText.includes(prompt),
        THREAD1_PROMPT,
        { timeout: 20000 },
      )
      .then(() => true)
      .catch(() => false);
    const markerSurvived = await page.evaluate(() => window.__noReloadMarker === true);
    checks.push({
      step: "switch-back-restores-history-without-reload",
      pass: historyRestored && markerSurvived,
      detail: `history: ${historyRestored}, no-reload marker: ${markerSurvived}`,
    });
    await page.screenshot({ path: `${SHOT_DIR}/02-thread1-restored.png`, fullPage: true });

    // Create-deck modal: opens from deck select, closes on Escape.
    log("Testing modal Escape...");
    await page.locator("aside select").selectOption("__new__");
    const modalOpen = await page
      .locator('input[placeholder="Deck name"]')
      .waitFor({ state: "visible", timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    await page.keyboard.press("Escape");
    const modalClosed = await page
      .locator('input[placeholder="Deck name"]')
      .waitFor({ state: "detached", timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    checks.push({ step: "create-modal-escape-closes", pass: modalOpen && modalClosed, detail: `open: ${modalOpen}, closed after Esc: ${modalClosed}` });

    const errDesktop = await checkForErrors(page, consoleErrors);

    // ---------- Mobile: drawer behavior ----------
    log("Mobile viewport checks...");
    const mobile = await browser.newContext({ viewport: { width: 430, height: 932 } });
    const mpage = await mobile.newPage();
    const mConsoleErrors = [];
    mpage.on("console", (msg) => { if (msg.type() === "error") mConsoleErrors.push(msg.text()); });
    mpage.on("pageerror", (err) => mConsoleErrors.push(String(err)));

    const murl = await signInUrl(clerk, user.id, BASE_URL);
    await mpage.goto(murl, { waitUntil: "domcontentloaded", timeout: 90000 });
    await mpage.waitForURL(/\/chat/, { timeout: 30000 }).catch(() => {});
    if (!mpage.url().includes("/chat")) {
      await mpage.goto(`${BASE_URL}/chat`, { waitUntil: "domcontentloaded", timeout: 90000 });
    }
    await mpage.locator("form textarea").first().waitFor({ state: "visible", timeout: 90000 });
    await mpage.waitForTimeout(3000);

    const textareaBox = await mpage.locator("form textarea").first().boundingBox();
    const chatFullWidth = textareaBox ? textareaBox.width > 250 : false;
    const asideBoxClosed = await mpage.locator("aside").boundingBox();
    const drawerClosed = asideBoxClosed ? asideBoxClosed.x < -100 : true;
    checks.push({
      step: "mobile-chat-full-width-drawer-closed",
      pass: chatFullWidth && drawerClosed,
      detail: `textarea width: ${textareaBox?.width}, aside x: ${asideBoxClosed?.x}`,
    });
    await mpage.screenshot({ path: `${SHOT_DIR}/03-mobile-closed.png`, fullPage: false });

    await mpage.getByRole("button", { name: "☰ Decks" }).click();
    await mpage.waitForTimeout(500); // drawer transition
    const asideBoxOpen = await mpage.locator("aside").boundingBox();
    const drawerOpen = asideBoxOpen ? Math.abs(asideBoxOpen.x) < 5 : false;
    checks.push({ step: "mobile-drawer-opens", pass: drawerOpen, detail: `aside x after toggle: ${asideBoxOpen?.x}` });
    await mpage.screenshot({ path: `${SHOT_DIR}/04-mobile-drawer-open.png`, fullPage: false });

    // The backdrop spans the viewport but its center is under the drawer
    // (z-index 40 over 39) -- click the visible strip right of the drawer,
    // like a real thumb would.
    await mpage.getByRole("button", { name: "Close deck panel" }).click({ position: { x: 400, y: 466 } });
    await mpage.waitForTimeout(500);
    const asideBoxReclosed = await mpage.locator("aside").boundingBox();
    const drawerReclosed = asideBoxReclosed ? asideBoxReclosed.x < -100 : true;
    checks.push({ step: "mobile-backdrop-closes-drawer", pass: drawerReclosed, detail: `aside x after backdrop click: ${asideBoxReclosed?.x}` });

    const errMobile = await checkForErrors(mpage, mConsoleErrors);
    const noErrors =
      errDesktop.errorBanner === 0 && errDesktop.failedToolChips === 0 && consoleErrors.length === 0 &&
      errMobile.errorBanner === 0 && errMobile.failedToolChips === 0 && mConsoleErrors.length === 0;
    checks.push({
      step: "no-error-banners-or-console-errors",
      pass: noErrors,
      detail: JSON.stringify({ errDesktop, errMobile, consoleErrors: consoleErrors.slice(0, 5), mConsoleErrors: mConsoleErrors.slice(0, 5) }),
    });

    log("\n=== SUMMARY ===");
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      log(`${c.pass ? "PASS" : "FAIL"}  ${c.step}`);
    }
    fs.writeFileSync(`${SHOT_DIR}/results.json`, JSON.stringify({ checks }, null, 2));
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
