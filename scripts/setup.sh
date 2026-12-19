#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "Magic the Agent — local setup"
echo ""

if [ -f .env.local ]; then
  echo ".env.local already exists. Delete it first to re-run."
  exit 1
fi

cp .env.example .env.local
chmod 600 .env.local

echo "Step 1/3: Clerk"
echo ""
echo "Get keys at https://dashboard.clerk.com (create a new app, then"
echo "API Keys → Show dev keys)."
echo ""
read -r -p "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY (pk_test_...): " clerk_pub
read -r -s -p "CLERK_SECRET_KEY (sk_test_...): " clerk_secret
echo ""

echo ""
echo "Step 2/3: OpenRouter"
echo ""
echo "Get a key at https://openrouter.ai/keys (free tier available)."
echo ""
read -r -s -p "OPENROUTER_API_KEY: " or_key
echo ""

echo ""
echo "Step 3/3: Postgres (DATABASE_URL)"
echo ""
read -r -s -p "DATABASE_URL (postgresql://...): " db_url
echo ""

# Portable across Linux/macOS and safe for special characters (&, |, /).
CLERK_PUB="$clerk_pub" CLERK_SECRET="$clerk_secret" OR_KEY="$or_key" DB_URL="$db_url" node -e '
const fs = require("node:fs");
let text = fs.readFileSync(".env.local", "utf8");
const setVar = (name, value) => {
  if (!value) return;
  const re = new RegExp(`^${name}=.*$`, "m");
  text = text.replace(re, `${name}=${value}`);
};
setVar("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", process.env.CLERK_PUB);
setVar("CLERK_SECRET_KEY", process.env.CLERK_SECRET);
setVar("OPENROUTER_API_KEY", process.env.OR_KEY);
setVar("DATABASE_URL", process.env.DB_URL);
fs.writeFileSync(".env.local", text);
'

echo ""
echo ".env.local configured."
echo ""
echo "Model: $(grep '^AGENT_MODEL=' .env.local | cut -d= -f2)"
echo ""
echo "Next:"
echo "  npm run db:migrate"
echo "  npm run dev    # http://localhost:3000"
