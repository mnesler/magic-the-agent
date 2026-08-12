// Reusable helpers for the Clerk "sign-in ticket" flow -- lets a script log
// a Playwright browser into the app as a real, throwaway user with zero UI
// interaction (no password field, no OTP). See SKILL.md for the full
// explanation of why this flow and not a password login.
import { createClerkClient } from "@clerk/backend";

export function makeClerk(secretKey) {
  if (!secretKey) throw new Error("CLERK_SECRET_KEY is required");
  return createClerkClient({ secretKey });
}

// Creates a throwaway user. `username` is required by this Clerk instance
// (a plain email-only createUser call 422s with form_data_missing) -- must
// be unique per call, hence the timestamp.
export async function createTestUser(clerk, { label = "e2e" } = {}) {
  const stamp = Date.now();
  const email = `mta-${label}-${stamp}@example.com`;
  const user = await clerk.users.createUser({
    emailAddress: [email],
    username: `mta_${label}_${stamp}`,
    password: `E2eTest!${Math.random().toString(36).slice(2)}A1`,
    skipPasswordChecks: true,
  });
  return { user, email };
}

// Returns a URL that, when visited, signs the browser in as `userId` and
// redirects into the app -- the "ticket" flow, meant for exactly this kind
// of server-to-server/test provisioning use case.
export async function signInUrl(clerk, userId, baseUrl, expiresInSeconds = 600) {
  const sit = await clerk.signInTokens.createSignInToken({ userId, expiresInSeconds });
  return `${baseUrl}/sign-in?__clerk_ticket=${sit.token}`;
}

export async function deleteTestUser(clerk, userId) {
  await clerk.users.deleteUser(userId).catch((e) => {
    console.warn("cleanup: failed to delete test user (non-fatal):", e.message);
  });
}
