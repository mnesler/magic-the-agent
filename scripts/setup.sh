#!/bin/bash
set -e

cd "$(dirname "$0")/.."

echo "Magic the Agent — local setup"
echo ""

if [ -f .env.local ]; then
  echo ".env.local already exists. Delete it first to re-run."
  exit 1
fi

cp .env.example .env.local

echo "Step 1/2: Clerk"
echo ""
echo "Get keys at https://dashboard.clerk.com (create a new app, then"
echo "API Keys → Show dev keys)."
echo ""
read -p "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY (pk_test_...): " clerk_pub
read -p "CLERK_SECRET_KEY (sk_test_...): " clerk_secret

sed -i "s|^NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$|NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$clerk_pub|" .env.local
sed -i "s|^CLERK_SECRET_KEY=$|CLERK_SECRET_KEY=$clerk_secret|" .env.local

echo ""
echo "Step 2/2: OpenRouter"
echo ""
echo "Get a key at https://openrouter.ai/keys (free tier available)."
echo ""
read -p "OPENROUTER_API_KEY: " or_key

sed -i "s|^OPENROUTER_API_KEY=$|OPENROUTER_API_KEY=$or_key|" .env.local

echo ""
echo ".env.local configured."
echo ""
echo "Model: $(grep '^AGENT_MODEL=' .env.local | cut -d= -f2)"
echo ""
echo "Next:"
echo "  npm run dev    # http://localhost:3000"
