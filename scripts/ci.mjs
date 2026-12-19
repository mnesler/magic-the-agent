// Local CI gate: typecheck -> lint -> offline unit tests -> production build.
// Supplies safe build-only placeholder env vars ONLY when neither the shell
// nor .env.local provides them, so `npm run ci` works in fresh checkouts.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const steps = [
  { name: "typecheck", cmd: "npm", args: ["run", "typecheck"] },
  { name: "lint", cmd: "npm", args: ["run", "lint"] },
  { name: "test", cmd: "npm", args: ["test"] },
  { name: "build", cmd: "npm", args: ["run", "build"], needsBuildEnv: true },
];

const hasEnvLocal = existsSync(".env.local");
const buildFallbackEnv = {
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
    "pk_test_Y2ktYnVpbGQtcGxhY2Vob2xkZXIuY2xlcmsuYWNjb3VudHMuZGV2JA",
  CLERK_SECRET_KEY: "sk_test_ci_placeholder",
  OPENROUTER_API_KEY: "sk-or-ci-placeholder",
  DATABASE_URL: "postgresql://ci:ci@localhost:5432/ci",
};

for (const step of steps) {
  console.log(`\n==> [ci] ${step.name}`);
  const env = { ...process.env };
  if (step.needsBuildEnv && !hasEnvLocal) {
    for (const [key, fallback] of Object.entries(buildFallbackEnv)) {
      if (!env[key]) env[key] = fallback;
    }
  }
  const result = spawnSync(step.cmd, step.args, { stdio: "inherit", env });
  if (result.status !== 0) {
    console.error(`\n[ci] failed at step: ${step.name}`);
    process.exit(result.status ?? 1);
  }
}

console.log("\n✓ [ci] all checks passed");
