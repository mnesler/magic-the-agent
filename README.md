# Magic the Agent

An AI-powered MTG Commander deck assistant. Built as an agentic experience MVP.

**Stack**
- **Next.js 15** (App Router, React 19)
- **Clerk** — auth (GitHub OAuth etc.)
- **Mastra** — agent framework (TS-native, built on AI SDK v5)
- **assistant-ui** — production-grade chat UI for React
- **AI SDK** — streaming protocol under the hood
- **AG-UI** — agent↔user protocol (free via Mastra)

**Phase 1 (this MVP)** — nail the agent experience. No real card data yet. Mock cards/decks in-memory so we can focus on:
- Auth flow
- Chat streaming
- Tool calling (agent invoking tools, visible to user)
- Multi-turn conversation
- Thread persistence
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
      page.tsx              # Chat UI
    api/
      chat/
        route.ts            # AI SDK chat endpoint (calls Mastra agent)
  components/
    chat.tsx                # assistant-ui Thread + Composer
    deck-panel.tsx          # Mock deck sidebar
  lib/
    auth.ts                 # Clerk helpers (current user, etc.)
    mock-deck.ts            # In-memory sample MTG deck
    mastra/
      index.ts              # Mastra instance
      agents/
        deck-agent.ts       # The MTG agent
      tools/
        lookup-card.ts      # Mock card lookup
        analyze-deck.ts     # Mock deck analysis
        list-themes.ts      # Mock theme enumeration
  proxy.ts                  # Clerk middleware (protects /chat) — Next.js 16 uses "proxy"
```

## What's an "agent experience"?

The chat UI shows:
- ✅ Streaming responses (token-by-token)
- ✅ Tool invocations rendered inline (e.g. "🔍 Looking up Sol Ring...")
- ✅ Multi-turn context
- ✅ Deck context injected into every message
- ✅ Thread persistence (per user, per session)

## Phase 2 (TODO)

- [ ] Replace mock data with real Scryfall/Spellbook ingest
- [ ] Add vector embeddings (Postgres+pgvector or LibSQL)
- [ ] Add RAG retrieval tool (real card search by similarity)
- [ ] Add combo-finding tool (Spellbook data)
- [ ] Add Moxfield URL fetch tool
- [ ] Add thread persistence (currently in-memory; wire to DB)
- [ ] Add power-assessment tool (real EDHREC-style analysis)