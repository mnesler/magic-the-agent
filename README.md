# Magic the Agent

An AI-powered MTG Commander (EDH) deck assistant. The agent has full control of the
user's decks — analysis, bulk edits with quantities, and deck management — with card
edits gated behind an in-chat approve/reject proposal flow.

**Stack**
- **Next.js 16** (App Router, React 19, Turbopack)
- **Clerk** — auth (GitHub OAuth etc.)
- **Mastra** — agent framework (TS-native, built on AI SDK v5)
- **Mastra Memory** — thread persistence via Postgres
- **Postgres** — Cloud SQL (`maxtory-db`), shared with the legacy backend's `mtg` database; real Scryfall card data + pgvector RAG search + Commander Spellbook combos
- **OpenRouter** — LLM routing (`AGENT_MODEL` env var picks the model)
- **AI SDK** — streaming protocol under the hood

---

## Quick start

```bash
# 1. Install
npm install

# 2. Get your keys
# - Clerk:      https://dashboard.clerk.com  (create app, copy publishable + secret key)
# - OpenRouter: https://openrouter.ai  (API key)

# 3. Configure
bash scripts/setup.sh   # interactive .env.local setup
# (or cp .env.example .env.local and fill in CLERK + OPENROUTER keys + DATABASE_URL)

# 4. Migrate the database
npm run db:migrate

# 5. Run
npm run dev
# → app on http://localhost:3000

# Optional: Mastra Studio (agent debugger)
npm run mastra:dev
# → studio on http://localhost:4111
```

## What the agent can do

- **Analyze** the loaded deck: themes, curve, colors, real assembled/near-complete combos (Commander Spellbook), mana-base check from real `produced_mana` data.
- **Edit the card list via proposals**: batches of adds/removes by card name with quantities (`13x Forest`), rendered as a green/red diff in chat the user approves or rejects. Quantities >1 are only legal for basic lands and "a deck can have any number" cards — Commander singleton is enforced server-side.
- **Manage decks**: list, create (name + commanders), rename, switch the active deck, and delete (two-step confirmation) — all from chat, executing immediately.
- **Import** a pasted plain-text decklist (quantities respected) as a new deck.
- **Suggest cards** via RAG vector search (Goop Mode: image grid with one-click adds), find cheaper alternatives, and look up any card.

## Layout

```
src/
  app/
    chat/                     # Chat page + client (useChat, thread mgmt, tool chips)
    api/
      chat/route.ts           # AI SDK chat endpoint → Mastra agent
      decks/                  # Deck CRUD, activate, quick-add, proposals approve/reject
  components/
    deck-panel/               # Deck sidebar: switcher, card list (qty badges), create/rename/delete
    deck-proposal-card.tsx    # Inline chat diff with Approve/Reject
    goop-card-grid.tsx        # Goop Mode suggestion grid
  lib/
    cards/                    # card-repo (Postgres + pgvector), combo-repo
    decks/                    # deck-service (all mutations), decklist parser, color identity
    mastra/
      index.ts                # Mastra instance (agents + storage)
      storage.ts              # Postgres store (Cloud SQL)
      memory.ts               # Mastra Memory (threads + working memory)
      deck-context.ts         # Per-request active-deck pin
      agents/deck-agent.ts    # The MTG agent (system prompt + tool registry)
      tools/                  # 14 tools: lookup, analyze, propose, deck mgmt, import, ...
  proxy.ts                    # Clerk middleware (Next 16 "proxy" convention)
db/migrations/                # Postgres schema (run via npm run db:migrate)
scripts/                      # setup, db-migrate, Scryfall ingest, backfills
```

## Storage (Postgres)

Thread persistence uses `@mastra/pg`'s `PostgresStore`, pointed at `DATABASE_URL` —
a required Postgres connection string. See `.env.example` for the local
(direct SSL) vs. Cloud Run (Unix socket) connection shapes. Deck/card/combo
tables live in the same database (`mta_*` prefix).
