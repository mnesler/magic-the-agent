// Regression test for the deck-panel "Export" button: clicking it must
// copy a Moxfield/Arena-compatible plaintext decklist ("Commander" / "Deck"
// section headers, "<qty> <name>" per line) to the clipboard.
//
// Usage (from repo root, dev server already running):
//   set -a && source .env.local && set +a
//   BASE_URL=http://localhost:3001 node .claude/skills/e2e-verify/export-deck-button.test.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeClerk, createTestUser, signInUrl, deleteTestUser } from "./lib/clerk-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SHOT_DIR = process.env.SHOT_DIR ?? path.join(__dirname, "shots", "export-deck");
const VIEWPORT = { width: 1280, height: 900 };

function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

async function main() {
  const secretKey = process.env.CLERK_SECRET_KEY;
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const clerk = makeClerk(secretKey);
  const { user, email } = await createTestUser(clerk, { label: "exportdeck" });
  log("Created throwaway user:", user.id, email);

  const checks = [];
  let browser;
  try {
    const url = await signInUrl(clerk, user.id, BASE_URL);
    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: VIEWPORT,
      permissions: ["clipboard-read", "clipboard-write"],
    });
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

    const exportBtn = page.getByRole("button", { name: /Export/ });
    const btnVisible = await exportBtn.isVisible().catch(() => false);
    checks.push({ step: "export-button-visible", pass: btnVisible, detail: `visible: ${btnVisible}` });

    if (btnVisible) {
      await exportBtn.click();
      await page.locator("text=✓ Copied").waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
      await page.screenshot({ path: `${SHOT_DIR}/00-copied-feedback.png`, fullPage: true });

      const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
      log("Clipboard content:\n" + clipboardText);

      checks.push({
        step: "clipboard-has-commander-header",
        pass: clipboardText.startsWith("Commander\n"),
        detail: clipboardText.slice(0, 60),
      });
      checks.push({
        step: "clipboard-has-deck-header",
        pass: /\n\nDeck\n/.test(clipboardText),
        detail: clipboardText.includes("\n\nDeck\n") ? "found" : "missing blank-line + Deck header",
      });
      const lines = clipboardText.split("\n").filter((l) => l && l !== "Commander" && l !== "Deck");
      const allQtyPrefixed = lines.every((l) => /^\d+ .+/.test(l));
      checks.push({
        step: "every-card-line-is-qty-space-name",
        pass: allQtyPrefixed && lines.length > 0,
        detail: `${lines.length} card lines, all qty-prefixed: ${allQtyPrefixed}`,
      });
    }

    const errorBanner = await page.locator("text=/^Error:/").count();
    checks.push({
      step: "no-errors",
      pass: errorBanner === 0 && consoleErrors.length === 0,
      detail: JSON.stringify({ errorBanner, consoleErrors: consoleErrors.slice(0, 5) }),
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
