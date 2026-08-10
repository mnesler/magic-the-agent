# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Magic the Agent — an AI-powered MTG Commander (EDH) deck assistant. Phase 1 MVP focused on the agent experience with mock card data. Phase 2 will add real card data via Scryfall/Spellbook ingest and vector search.

## Commands

```bash
npm run dev          # Next.js dev server (Turbopack) → http://localhost:3000
npm run build        # Production build
npm run lint         # ESLint via Next.js
npm run mastra:dev   # Mastra Studio (agent debugger) → http://localhost:4111
bash scripts/setup.sh  # Interactive .env.local setup (Clerk + OpenRouter keys)
```

## Architecture

**Stack:** Next.js 16 (App Router, React 19) + Clerk auth + Mastra agent framework + AI SDK v5 + OpenRouter LLM routing + Postgres storage (Cloud SQL).

### Request flow

1. User sends message from `src/app/chat/chat.tsx` (client, `useChat` from `@ai-sdk/react`)
2. POST → `src/app/api/chat/route.ts` — authenticates via Clerk, resolves/creates thread in Mastra Memory, calls `handleChatStream` with the `deckAgent`
3. `src/lib/mastra/agents/deck-agent.ts` — the agent. Uses OpenRouter (`AGENT_MODEL` env var, default `ministral-8b`). Dynamic system prompt injects the user's deck context. Has three mock tools and a `TopicGateProcessor` input processor
4. Response streams back as `UIMessageStreamResponse` (AI SDK protocol)

### Key modules

- **`src/lib/mastra/index.ts`** — Mastra instance, registers agents + storage
- **`src/lib/mastra/memory.ts`** — Mastra Memory config (thread persistence, working memory scoped per resource/user, last 20 messages)
- **`src/lib/mastra/storage.ts`** — `PostgresStore` from `@mastra/pg`, built from the required `DATABASE_URL`. Points at the `maxtory-db` Cloud SQL instance (database `mtg`, shared with the legacy backend); connects directly over SSL locally, over the Cloud SQL Unix socket on Cloud Run
- **`src/lib/mastra/processors/topic-gate.ts`** — input processor that regex-classifies off-topic messages and rewrites them into refusal instructions before they reach the LLM
- **`src/lib/mock-deck.ts`** — hardcoded card pool and sample Atraxa deck (Phase 1 placeholder)
- **`src/proxy.ts`** — Clerk middleware (Next.js 16 "proxy" convention). All routes require auth except `/sign-in`, `/sign-up`, `/api/webhooks`

### Agent tools (all mock, `src/lib/mastra/tools/`)

`lookup-card`, `list-deck-cards`, `analyze-deck` — operate on the in-memory mock deck data.

### Thread management

Thread IDs are generated client-side (`crypto.randomUUID`), stored in localStorage keyed by `mta:thread:{userId}`. The API route creates threads in Mastra Memory on first use and enforces `resourceId === userId` ownership.

## Path alias

`@/*` maps to `./src/*` (configured in tsconfig.json).

## Environment variables

Required: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `OPENROUTER_API_KEY`, `DATABASE_URL` (Postgres connection string)
Optional: `AGENT_MODEL` (OpenRouter model ID)

## Conventions

- No CSS framework — inline styles with CSS custom properties (`--bg`, `--border`, `--accent`, etc.) defined in `globals.css`
- Agent is strictly scoped to MTG Commander topics (enforced by both the system prompt and the `TopicGateProcessor`)
- The chat route includes a `withRetry` wrapper for transient LLM errors (429, 5xx) with exponential backoff
