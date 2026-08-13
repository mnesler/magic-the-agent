---
name: e2e-verify
description: Real browser end-to-end verification for Magic the Agent -- logs in via Clerk sign-in tokens (no password UI), drives the chat with Playwright, and screenshots the result. Use before claiming a UI or chat-flow change works, or whenever asked to test/verify/screenshot the running app.
metadata:
  stack: playwright, "@clerk/backend"
  proven: "6/6 chat prompts + Goop Mode round verified 2026-08; mana-symbol rendering verified 2026-08"
---

## When to use

Any time you've changed something a user would actually look at or click --
chat responses, tool-call rendering, the deck panel, a new component -- and
you want proof it works, not just a clean `tsc`/`next build`. Type checking
and builds verify the code compiles; this verifies the feature. Reach for
this before reporting UI or chat-flow work as done.

Not needed for pure backend/data changes with no rendered surface (e.g. a
migration, a repo function with no UI consumer) -- a direct script against
the function, or `EXPLAIN ANALYZE`, is faster and just as conclusive there.

## Why this shape

The app requires Clerk auth on every route except `/sign-in`, `/sign-up`,
and `/api/webhooks` (see `src/proxy.ts`). There's no test-mode bypass, and
scripting a real password+form login is slow and brittle. Clerk's Backend
API instead supports a **sign-in ticket** flow built exactly for
server-to-server provisioning: create a throwaway user, mint a short-lived
sign-in token for them, and open a URL containing that token. The browser
lands authenticated with zero form interaction. This is the one non-obvious
piece of the whole setup -- everything else is standard Playwright.

## Quick start

```bash
cd .claude/skills/e2e-verify
npm install
npx playwright install chromium   # idempotent; skips if already cached in ~/.cache/ms-playwright/

# from the repo root, with the dev server already running (see below):
set -a && source ../../../.env.local && set +a
node verify.mjs
```

`verify.mjs` is a template: edit the `CONFIG` block at the top (prompts to
send, an optional `runUiChecks(page)` for component-level checks that don't
go through chat at all) and run it. `lib/clerk-session.mjs` exports the
auth helpers standalone if you'd rather write a bespoke one-off script for
something the template doesn't fit.

## Starting the dev server

```bash
cd <repo root>   # e.g. $(git rev-parse --show-toplevel)
(npm run dev > /tmp/mta-dev.log 2>&1 &)
for i in $(seq 1 30); do
  curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/api/health | grep -q 200 && break
  sleep 1
done
curl -s http://localhost:3000/api/health   # {"status":"ok","timestamp":...}
```

Stop it after: `pkill -f "next dev"`. Poll `/api/health`, don't sleep a
fixed guess -- first compile can take a few seconds longer than expected.

## The login flow, concretely

```js
import { createClerkClient } from "@clerk/backend";
const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });

const user = await clerk.users.createUser({
  emailAddress: [`mta-e2e-${Date.now()}@example.com`],
  username: `mta_e2e_${Date.now()}`,      // required -- see gotchas below
  password: `E2eTest!${Math.random().toString(36).slice(2)}A1`,
  skipPasswordChecks: true,
});
const sit = await clerk.signInTokens.createSignInToken({ userId: user.id, expiresInSeconds: 600 });

await page.goto(`${BASE_URL}/sign-in?__clerk_ticket=${sit.token}`, { waitUntil: "networkidle" });
await page.waitForURL(/\/chat/, { timeout: 20000 });
```

Always delete the user afterward (`clerk.users.deleteUser(user.id)`, in a
`finally` block) -- these are real rows in the shared Clerk instance, not a
sandbox.

## Driving the chat

- Input: `page.locator("form textarea").first()` (a textarea since the
  multi-line decklist-paste change -- `form input` matches nothing now).
  Plain Enter sends; Shift+Enter is a newline.
- Send: `page.getByRole("button", { name: "Send" })` -- it swaps to a
  "Stop" button while a response streams, and back to "Send" when done.
  Wait on that swap rather than a fixed timeout:
  ```js
  await page.getByRole("button", { name: "Send" }).waitFor({ state: "visible", timeout: 150000 });
  ```
  Use a genuinely long timeout (150s+). Real OpenRouter latency on this
  model has legitimately run 60-90s on a single response -- that's not a
  bug, don't "fix" a slow-but-200 response by shortening the wait.
- Goop Mode toggle: type `/goop` (or `/goop on` / `/goop off`) as a chat
  message and send it like any other prompt.
- New deck: **not a button** -- it's the `+ New Deck…` option in the deck
  `<select>` (`src/components/deck-panel/deck-switcher.tsx`). Selecting it
  opens `create-deck-modal.tsx`, which has its own text input.

## Checking for errors

```js
const errorBanner = await page.locator("text=/^Error:/").count();       // chat.tsx's top-level error banner
const failedToolChips = await page.locator("text=✗ error").count();     // a tool call that errored inline
```

Also wire up console/page error capture before navigating, since a React
render error won't necessarily produce either of the above:
```js
const consoleErrors = [];
page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
page.on("pageerror", (err) => consoleErrors.push(String(err)));
```
A clean pass is `errorBanner === 0 && failedToolChips === 0 && consoleErrors.length === 0`.

## Screenshots

- Full page, general state: `await page.screenshot({ path, fullPage: true })`
- One component close-up: scope to a locator first, e.g.
  `await page.locator(".commander-card").first().screenshot({ path })`
- Set `viewport` on the browser context up front -- `{ width: 430, height: 932 }`
  reproduces a phone-sized layout, `{ width: 1280, height: 900 }` a desktop one.
- To confirm something rendered correctly without eyeballing a PNG (e.g.
  confirming an `<img>` resolved to the right URL), query the DOM directly
  instead of just screenshotting:
  ```js
  const srcs = await page.locator("img[alt^='{']").evaluateAll(
    (els) => els.map((el) => ({ alt: el.getAttribute("alt"), src: el.getAttribute("src") })),
  );
  ```
- Send the resulting PNGs to the user with `SendUserFile` so they can see
  the result inline, not just a text claim that it worked.

## Gotchas learned the hard way

- `clerk.users.createUser` with only an email 422s
  (`form_data_missing`, `["username"]`) -- this Clerk instance requires a
  username. Always pass one, unique per call.
- `npx playwright install` doesn't need `--with-deps` on this machine --
  the shared libs Chromium needs are already present. Try without first.
- A 90s timeout tripping on a request that server logs show returned `200`
  is not an app bug -- it's real model latency. Raise the timeout, don't
  go hunting for an error that isn't there.
- `PgVector`/general Postgres connections can have a cold-start tax after
  an idle gap (see the pool `idleTimeoutMillis` fix in git history) --
  if a first request in a fresh test run looks slower than the rest,
  that's expected, not a regression.

## File layout

```
.claude/skills/e2e-verify/
  SKILL.md               this file
  package.json            playwright + @clerk/backend, pinned
  lib/clerk-session.mjs   auth helpers (createTestUser/signInUrl/deleteTestUser)
  verify.mjs              editable template: config block + login + prompts + screenshots + error check
```

`node_modules/`, `shots/`, and `package-lock.json` are gitignored inside
this skill dir -- reinstall with `npm install` in a fresh checkout.
