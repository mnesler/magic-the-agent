# Magic the Agent

An AI-powered MTG Commander deck assistant. Built as an agentic experience MVP.

**Stack**
- **Next.js 16** (App Router, React 19, Turbopack)
- **Clerk** — auth (GitHub OAuth etc.)
- **Mastra** — agent framework (TS-native, built on AI SDK v5)
- **Mastra Memory** — thread persistence via LibSQL
- **LibSQL** — local SQLite for MVP (file:./data/mastra.db), swap to Turso/Postgres later
- **AI SDK** — streaming protocol under the hood
- **AG-UI** — agent↔user protocol (free via Mastra)

**Phase 1 (this MVP)** — nail the agent experience. No real card data yet. Mock cards/decks in-memory so we can focus on:
- Auth flow (Clerk)
- Chat streaming (AI SDK v5)
- Tool calling (Mastra tools, visible to user)
- Multi-turn conversation
- Thread persistence (LibSQL/SQLite local file)
- Deck context injection

**Phase 2** — wire real card data (Scryfall/Spellbook ingest, Postgres/Turso with vectors, RAG retrieval).

---

## Quick start

```bash
# 1. Install
npm install

# 2. Get your keys
# - Clerk:  https://dashboard.clerk.com  (create app, copy publishable + secret key)
# - Anthropic: https://console.anthropic.com  (API key)

# 3. Configure
cp .env.example .env.local
# fill in CLERK + ANTHROPIC keys

# 4. Run
npm run dev
# → app on http://localhost:3000

# Optional: Mastra Studio (agent debugger)
npm run mastra:dev
# → studio on http://localhost:4111
```

## Layout

```
src/
  app/
    layout.tsx              # Clerk + AssistantUI providers
    page.tsx                # Landing / redirect to /chat
    sign-in/[[...rest]]/    # Clerk hosted sign-in
    sign-up/[[...rest]]/    # Clerk hosted sign-up
    chat/
      page.tsx              # Chat page (server) — passes userId
      chat.tsx              # Client chat (useChat + threadId + tool chips)
    api/
      chat/
        route.ts            # AI SDK chat endpoint → Mastra agent
  components/
    deck-panel.tsx          # Mock deck sidebar
    chat.tsx                # (placeholder)
  lib/
    auth.ts                 # Clerk helpers (current user, etc.)
    mock-deck.ts            # In-memory sample MTG deck
    mastra/
      index.ts              # Mastra instance (agents + storage)
      storage.ts            # LibSQL store (SQLite file → Turso/Postgres swap)
      memory.ts             # Mastra Memory (threads + working memory)
      agents/
        deck-agent.ts       # The MTG agent
      tools/
        lookup-card.ts      # Mock card lookup
        list-deck-cards.ts  # Mock deck list
        analyze-deck.ts     # Mock deck analysis
  proxy.ts                  # Clerk middleware (Next 16 "proxy" convention)
  data/
    mastra.db               # SQLite (auto-created, gitignored)
```

## Storage (MVP: local SQLite)

Thread persistence uses LibSQL-backed SQLite at `./data/mastra.db` (auto-created on first dev start).

**Swap to remote** (when you have Postgres/Turso creds):
```bash
# .env.local
DATABASE_URL=libsql://your-db.turso.io
DATABASE_AUTH_TOKEN=...
```
That alone migrates storage. Code change: swap `@mastra/libsql` → `@mastra/pg` in `src/lib/mastra/storage.ts`. Agent + memory config don't change.

## What's an "agent experience"?

The chat UI shows:
- ✅ Streaming responses (token-by-token)
- ✅ Tool invocations rendered inline (e.g. "🔧 analyze-deck(...) ✓")
- ✅ Multi-turn context (persisted in SQLite per user per thread)
- ✅ Deck context injected into every message
- ✅ Thread persistence across server restarts
- ✅ "new thread" button to start a fresh conversation
- ✅ Working memory (resource-scoped, persists notes across threads)

## Phase 2 (TODO)

- [ ] Replace mock data with real Scryfall/Spellbook ingest
- [ ] Add vector embeddings (Postgres+pgvector, keep LibSQL for relational)
- [ ] Add RAG retrieval tool (real card search by similarity)
- [ ] Add combo-finding tool (Spellbook data)
- [ ] Add Moxfield URL fetch tool
- [ ] Add thread list sidebar (multiple threads per user)
- [ ] Add power-assessment tool (real EDHREC-style analysis)
- [ ] Migrate from SQLite → Postgres when GCP creds land