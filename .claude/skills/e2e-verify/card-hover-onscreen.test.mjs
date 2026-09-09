// Regression check for the reported bug: hovering the commander card (near
// the top of the deck panel's own scrollable box) or one of the first
// mainboard rows sent the card-preview image partly/fully off-screen. Root
// cause: CardNameSpan used to render the preview as a CSS position:absolute
// child, which gets clipped by the deck panel's overflowY:auto ancestor and
// has no room to open upward near the top of the viewport. Fix: the preview
// now portals into document.body as position:fixed, computed + clamped to
// the viewport on hover (see card-name-span.tsx).
//
// This asserts the portaled preview's bounding box, not just that hover
// "does something" -- it must be fully within [0, innerWidth] x
// [0, innerHeight] for both the commander and an early mainboard row.
//
// Usage (from repo root, dev server already running):
//   set -a && source .env.local && set +a
//   node .claude/skills/e2e-verify/card-hover-onscreen.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "card-hover");
const VIEWPORT = { width: 1280, height: 900 };

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

// Hovers a trigger, waits for the portaled <img> to appear, returns its
// bounding rect plus the viewport size to check against.
async function hoverAndMeasure(page, triggerLocator) {
  await triggerLocator.scrollIntoViewIfNeeded();
  await triggerLocator.hover();
  const img = page.locator("body > img").last();
  await img.waitFor({ state: "visible", timeout: 5000 });
  await page.waitForTimeout(150); // let the (loading) image settle its box
  const box = await img.boundingBox();
  const viewport = page.viewportSize();
  await triggerLocator.hover({ position: { x: -10, y: -10 } }).catch(() => {});
  return { box, viewport };
}

function fullyOnScreen(box, viewport) {
  if (!box) return false;
  return (
    box.x >= 0 &&
    box.y >= 0 &&
    box.x + box.width <= viewport.width + 0.5 &&
    box.y + box.height <= viewport.height + 0.5
  );
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "cardhover" });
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
    await page.waitForTimeout(3000); // let the auto-seeded deck panel load

    // --- Commander card, top of the panel -------------------------------
    const commanderTrigger = page.locator(".commander-card .card-hover").first();
    await commanderTrigger.waitFor({ state: "visible", timeout: 15000 });
    log("Hovering commander card...");
    const { box: cBox, viewport } = await hoverAndMeasure(page, commanderTrigger);
    await page.screenshot({ path: `${SHOT_DIR}/00-commander-hover.png`, fullPage: false });
    checks.push({
      step: "commander-preview-fully-on-screen",
      pass: fullyOnScreen(cBox, viewport),
      detail: JSON.stringify({ box: cBox, viewport }),
    });

    // --- First mainboard row, also near the top of the panel ------------
    const firstRowTrigger = page.locator(".deck-panel .card-hover, aside .card-hover").nth(1);
    const rowVisible = await firstRowTrigger.isVisible().catch(() => false);
    if (rowVisible) {
      log("Hovering first mainboard row...");
      const { box: rBox, viewport: vp2 } = await hoverAndMeasure(page, firstRowTrigger);
      await page.screenshot({ path: `${SHOT_DIR}/01-first-row-hover.png`, fullPage: false });
      checks.push({
        step: "first-row-preview-fully-on-screen",
        pass: fullyOnScreen(rBox, vp2),
        detail: JSON.stringify({ box: rBox, viewport: vp2 }),
      });
    } else {
      checks.push({ step: "first-row-preview-fully-on-screen", pass: false, detail: "no second .card-hover trigger found in panel" });
    }

    // --- Font sanity: body should resolve to Manrope, not the old stack -
    const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    checks.push({
      step: "font-is-manrope",
      pass: /manrope/i.test(bodyFont),
      detail: bodyFont,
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
    fs.writeFileSync(`${SHOT_DIR}/results.json`, JSON.stringify({ checks, consoleErrors }, null, 2));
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
