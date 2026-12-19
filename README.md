# Magic the Agent

An AI deck-building assistant for Magic: The Gathering **Commander (EDH)**.

**The goal:** make building and tuning a Commander deck a conversation. Instead of
juggling a deck site, a card database, and a combo wiki, you tell the agent what you
want — "add 10 more lands", "what's my curve look like", "find me cheaper ramp" — and
it does the work against real card data, with you approving anything that changes
your deck.

## The agent

One agent (`src/lib/mastra/agents/deck-agent.ts`) owns the user's decks and is
strictly scoped to Commander topics. It has 16 tools across four responsibilities:

| Responsibility | What it does |
|---|---|
| **Analyze** | Themes, mana curve, color pips, mana-base health, and real assembled / near-complete combos (Commander Spellbook data). |
| **Edit cards** | Proposes batches of adds/removes by card name with quantities (`propose-deck-changes`) or server-assembled bulk fills (`fill-deck`). Rendered as a green/red diff in chat — **nothing changes until the user hits Approve.** Commander singleton rules are enforced server-side. |
| **Manage decks** | List, create, rename, switch, and delete decks. These run immediately from chat (delete is behind a two-step confirmation). |
| **Discover** | Semantic card suggestions via pgvector RAG search, EDHREC community commander synergies, cheaper-alternative lookups, plain-text decklist import, and single-card lookups. |

The split is deliberate: **deck management is instant, card edits need consent.**
Renaming a deck is trivially reversible; replacing 12 cards is not.

## Stack

- **Next.js 16** — App Router, React 19, Turbopack
- **Mastra** — TypeScript agent framework (tools, memory, request context)
- **AI SDK v5** — streaming chat protocol
- **OpenRouter** — LLM routing; swap models with the `AGENT_MODEL` env var
- **Postgres** (Cloud SQL) — decks, real Scryfall card data, Commander Spellbook
  combos, **pgvector** embeddings for semantic search, and Mastra Memory thread
  persistence
- **Clerk** — auth; every route is protected except sign-in/sign-up/health

No CSS framework — inline styles over CSS custom properties in `globals.css`.

## Quick start

```bash
npm install
bash scripts/setup.sh   # interactive .env.local (Clerk + OpenRouter keys + DATABASE_URL)
npm run db:migrate      # apply db/migrations/*.sql
npm run db:ingest       # load Scryfall bulk card data
npm run dev             # → http://localhost:3000
```

Optional: `npm run mastra:dev` starts Mastra Studio (agent debugger) on `:4111`.

## Layout

```
src/
  app/chat/            Chat page: thread switcher, message stream, tool chips
  app/api/             chat (+ history/threads), decks CRUD, proposals approve/reject
  components/          Deck sidebar, inline proposal diff, Goop Mode card grid
  lib/cards/           Card repo (Postgres + pgvector), combo repo, EDHREC synergy repo
  lib/decks/           deck-service — ALL deck mutations, ownership-checked
  lib/mastra/          Agent, memory, per-request deck pin, and the 16 tools
db/migrations/         Schema, applied in order
.claude/skills/        e2e-verify: real-browser Playwright verification
```

`src/lib/decks/deck-service.ts` is the chokepoint — every mutation goes through it
and checks ownership, so no tool or route can touch a deck the user doesn't own.

## Testing

Fast offline checks (no DB or API keys needed):

```bash
npm run ci          # full local CI gate: typecheck + lint + unit tests + build
npm run typecheck
npm run lint
npm test
```

End-to-end verification runs a real browser against a real Clerk session:

```bash
cd .claude/skills/e2e-verify && npm install
set -a && source ../../../.env.local && set +a
cd ../../.. && node .claude/skills/e2e-verify/history-replay-and-input.test.mjs
```
