# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Magic the Agent — an AI-powered MTG Commander (EDH) deck assistant. Real Scryfall card
data in Postgres (pgvector RAG search, Commander Spellbook combos). The agent has full
control of the user's decks: card edits go through an in-chat approve/reject proposal
flow; deck management (create/rename/switch/delete/list) executes immediately from chat.

## Commands

```bash
npm run dev          # Next.js dev server (Turbopack) → http://localhost:3000
npm run build        # Production build
npm run typecheck    # TypeScript check (tsc --noEmit)
npm run lint         # ESLint 9 flat config
npm test             # Fast offline unit tests (node:test via tsx)
npm run ci           # Full local CI gate (typecheck + lint + test + build)
npm run mastra:dev   # Mastra Studio (agent debugger) → http://localhost:4111
npm run db:migrate   # Apply db/migrations/*.sql (idempotent, ordered)
npm run db:ingest    # Scryfall bulk ingest into mta_cards
bash scripts/setup.sh  # Interactive .env.local setup (Clerk + OpenRouter + DATABASE_URL)
```

## Architecture

**Stack:** Next.js 16 (App Router, React 19) + Clerk auth + Mastra agent framework + AI SDK v5 + OpenRouter LLM routing + Postgres storage (Cloud SQL).

### Request flow

1. User sends message from `src/app/chat/chat.tsx` (client, `useChat` from `@ai-sdk/react`)
2. POST → `src/app/api/chat/route.ts` — authenticates via Clerk, resolves/creates thread in Mastra Memory, pins `userId`/`goopMode`/`activeDeckId`/`threadId` on a `RequestContext`, calls `handleChatStream` with the `deckAgent`
3. `src/lib/mastra/agents/deck-agent.ts` — the agent. Uses OpenRouter (`AGENT_MODEL` env var). Dynamic system prompt injects the user's deck (with card quantities). 16 tools + a `TopicGateProcessor` input processor
4. Response streams back as `UIMessageStreamResponse` (AI SDK protocol). `chat.tsx` watches tool-result parts: deck-mutating tools (import/create/switch/delete/rename) trigger a sidebar + active-deck-id refresh via `chat-layout.tsx`'s `refreshDeckState`

### Key modules

- **`src/lib/decks/deck-service.ts`** — ALL deck mutations (create/rename/delete/activate/propose/approve/reject/quick-add/import). Every mutation checks ownership. Proposals are JSONB `{cardId, qty, reason}` batches; one pending per deck (new ones supersede)
- **`src/lib/cards/card-repo.ts`** — card lookups (exact + DFC front-face fallback + conservative `resolveCardByName`), pgvector RAG search, `isCommanderEligible` / `canHaveAnyNumber` (eligibility logic MUST stay in sync with `scripts/ingest-cards.ts` and migration 0005)
- **`src/lib/mastra/deck-context.ts`** — per-request active-deck pin; tools that change the active deck (create/switch/delete/import) must call `pinActiveDeck` so later steps in the same turn see the new deck
- **`src/lib/mastra/memory.ts`** — Mastra Memory config (thread persistence, working memory scoped per resource/user, last 20 messages)
- **`src/lib/mastra/processors/topic-gate.ts`** — input processor that regex-classifies off-topic messages and rewrites them into refusal instructions before they reach the LLM
- **`src/proxy.ts`** — Clerk middleware (Next.js 16 "proxy" convention). All routes require auth except `/sign-in`, `/sign-up`, `/api/health`

### Card quantities

Commander is singleton EXCEPT basic lands and "a deck can have any number" cards
(`canHaveAnyNumber`). `mta_deck_cards` keeps `UNIQUE(deck_id, card_id)` with a `qty`
column — multiple copies are a qty bump on one row, never extra rows (this keeps every
`ON CONFLICT` upsert, React key, and dedup path working). Adds increment via
`ON CONFLICT ... DO UPDATE SET qty = qty + EXCLUDED.qty`; removes delete-first when
`qty <= n` (decrementing to 0 would trip the `CHECK (qty >= 1)`). `DeckDetail.cards`
is `DeckCardEntry[]` (`{card, qty}`) — analysis tools expand by qty for curve/pip math.

### Agent tools (`src/lib/mastra/tools/`)

`lookup-card`, `list-deck-cards`, `analyze-deck`, `propose-deck-changes` (name- or
id-based entries with qty; resolves names server-side — bulk asks like "add 40 lands"
are ONE call), `suggest-cards` (Goop Mode only), `find-combos`, `commander-synergies`
(EDHREC community data, lazy-fetched + cached in `mta_commander_synergy` — see
`src/lib/cards/synergy-repo.ts`), `mana-base-check`,
`import-decklist`, `find-cheaper-alternative`, `list-decks`, `create-deck`,
`rename-deck`, `switch-deck`, `delete-deck` (two-step `confirm` gate — dry-run first,
`confirm: true` only after explicit user confirmation).

### Thread management

Thread IDs are generated client-side (`crypto.randomUUID`), stored in localStorage keyed by `mta:thread:{userId}`. The API route creates threads in Mastra Memory on first use and enforces `resourceId === userId` ownership. The thread id is pinned on the request context so proposals record which thread created them.

### Migrations

`db/migrations/*.sql`, applied in order by `npm run db:migrate`. Never edit an applied
migration — add a new one. (Historical note: 0001's comment about "Phase 1 mock data"
describes a deleted era; card data is real Scryfall rows in `mta_cards`.)

## Path alias

`@/*` maps to `./src/*` (configured in tsconfig.json).

## Environment variables

Required: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `OPENROUTER_API_KEY`, `DATABASE_URL` (Postgres connection string)
Optional: `AGENT_MODEL` (OpenRouter model ID)

## Conventions

- No CSS framework — inline styles with CSS custom properties (`--bg`, `--border`, `--accent`, etc.) defined in `globals.css`
- Agent is strictly scoped to MTG Commander topics (enforced by both the system prompt and the `TopicGateProcessor`)
- The chat route includes a `withRetry` wrapper for transient LLM errors (429, 5xx) with exponential backoff
- Deck loads are lenient about unresolvable `card_id` rows (warn + drop) so one bad row never 500s chat
- e2e verification lives in `.claude/skills/e2e-verify/` (Clerk ticket auth + Playwright); pass/fail tests follow the `checks[]` + `results.json` + exit-code shape of `deck-switch-no-bleed.test.mjs`
