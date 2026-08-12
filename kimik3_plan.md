# Full Plan: Multi-Deck "Load Deck" + Agent Deck Control with Git-Style Approvals + Card Images + Goop Mode

## Locked design decisions (from user answers)

1. **Mutation model** — the agent NEVER mutates decks directly. Every agent add/remove becomes a pending proposal rendered as a git-style diff in chat; only user approval writes to Postgres.
2. **Deck creation** — chat-only. The agent creates decks via a `create-deck` tool; no forms. Cards must come from the mock pool (Phase 1).
3. **Color identity** — `lookup-card` *flags* off-color results; `propose-deck-changes`, `create-deck`, `show-cards`, and the direct-add endpoint *hard-block* them.
4. **Diff UI** — inline in the chat stream with Approve/Reject buttons.
5. **Goop "+" button** — direct add (user click = approval), server-validated.
6. **Goop strictness** — literally images only; failures/off-topic surface as a "no cards" placeholder tile, zero prose.
7. **Hover previews** — chat mentions AND deck panel rows.

---

## 1. Database schema — `db/schema.sql` (new)

Plain SQL, idempotent, run via `psql "$DATABASE_URL" -f db/schema.sql`. `mta_` prefix avoids collisions in the shared `mtg` database. Add `npm run db:migrate` script.

```sql
mta_decks
  id UUID PK DEFAULT gen_random_uuid()
  user_id TEXT NOT NULL                -- Clerk id
  name TEXT NOT NULL
  created_at, updated_at TIMESTAMPTZ DEFAULT now()

mta_deck_cards                          -- card snapshot per row (Phase 2 Scryfall
  id UUID PK                            --   table can later join on card_id)
  deck_id UUID REFERENCES mta_decks ON DELETE CASCADE
  card_id TEXT NOT NULL                 -- slug, e.g. "sol-ring"
  name, mana_cost, type, text TEXT
  cmc NUMERIC, colors TEXT[], themes TEXT[], rarity TEXT
  image_url TEXT NOT NULL DEFAULT ''
  is_commander BOOLEAN DEFAULT FALSE
  UNIQUE (deck_id, card_id)             -- singleton enforcement

mta_deck_proposals                      -- the "git commits" awaiting review
  id UUID PK
  deck_id UUID REFERENCES mta_decks ON DELETE CASCADE
  user_id TEXT, thread_id TEXT
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected'))
  rationale TEXT                        -- agent's "commit message"
  adds JSONB    -- [card snapshots]     -- green lines
  removes JSONB -- [{card_id, name}]    -- red lines
  created_at, resolved_at TIMESTAMPTZ
```

Commanders are `mta_deck_cards` rows with `is_commander = true` (max 2, enforced at creation). Proposals only touch the 99.

## 2. Data layer

- **`src/lib/db.ts`** (new) — `pg` Pool from `DATABASE_URL`. Add `pg` + `@types/pg` as direct deps (already transitive via `@mastra/pg`; same connection-string handling as `PostgresStore`, works locally over SSL and on the Cloud SQL socket).
- **`src/lib/decks.ts`** (new) — typed helpers: `listDecks(userId)`, `getDeck(deckId, userId)`, `createDeck(...)`, `addCardToDeck(...)` (validated direct add for goop "+"), `createProposal(...)`, `getProposal(id)`, `resolveProposal(id, action)` (approve applies adds/removes + marks approved in one transaction), `listPendingProposals(deckId)`.
- **Lazy seed**: `listDecks` auto-creates the sample Atraxa deck from `SAMPLE_DECK` when a user has zero decks, so first login just works.

## 3. Card pool — `src/lib/mock-deck.ts` (modified)

- Add `imageUrl: string` to `MTGCard`; populate every card with its Scryfall `image_uris.normal` CDN URL (verified hotlinkable — fetched once at implementation time, hardcoded). Fallback builder for anything missing: `api.scryfall.com/cards/named?exact={name}&format=image&version=normal`.
- Expand pool so partners + color identity are demonstrable: add **Tymna the Weaver** ({1}{W}{B}) and **Kraum, Ludevic's Opus** ({4}{U}{R}) as a partner pair, plus ~3 supporting cards (e.g. Phyrexian Arena, Brainstorm, Talisman of Progress).
- Helpers: `getCardByName`, `colorIdentityOf(commanders)` (union of colors), `isLegalInIdentity(card, identity)` (colorless always legal), `isLegendaryCreature`, `hasPartner`.
- Export client-safe `CARD_INDEX`: lowercased name → `{ name, imageUrl }` (no server-only deps, importable from client components).

## 4. API routes (all Clerk-authed, ownership-checked)

| Route | Purpose |
|---|---|
| `GET /api/decks` | List user's decks (lazy-seeds sample deck) |
| `GET /api/decks/[deckId]` | Full detail: commanders, grouped cards (with `imageUrl`), pending proposals |
| `POST /api/decks/[deckId]/cards` | Direct add (goop "+"): validates ownership, pool membership, **color identity ⊆ commanders'**, singleton → inserts row |
| `GET /api/decks/[deckId]/proposals/[proposalId]` | Live proposal status (for correct rendering on history reload) |
| `POST /api/decks/[deckId]/proposals/[proposalId]` | `{action: "approve"\|"reject"}` — approve mutates `mta_deck_cards` transactionally |
| `POST /api/chat` (modified) | Accept `deckId` + `mode` in body; verify deck ownership; set both in `RequestContext` |

## 5. Agent — `deck-agent.ts` + tools

**RequestContext** gains `deckId` and `mode` (`"chat" | "goop"`). `instructions` becomes async: loads the active deck from Postgres and injects commander(s), **color identity**, the full card list, pending-proposal warning ("one at a time — don't stack proposals"), and the mode block.

**New tools:**
- `create-deck { name, commanders[], cards?[] }` — validates: commanders are legendary creatures from the pool; 2 commanders ⇒ both must have Partner; every card resolves in pool + passes color identity. Returns `deckId`.
- `list-decks {}` — user's decks with commanders + counts.
- `propose-deck-changes { adds[], removes[], rationale }` — **hard-blocks** unknown cards, off-color adds, removes not in deck, duplicates (singleton). Creates a `pending` proposal; output carries full add/remove detail for the diff renderer. Never mutates the deck.
- `show-cards { cards[] }` — goop output channel. Resolves names against pool, **hard-filters off-color + unknown** (returns a `dropped` list), returns snapshots with `imageUrl`.

**Updated tools:**
- `lookup-card` — each result gets `legalInLoadedDeck: boolean` + `imageUrl`.
- `list-deck-cards`, `analyze-deck` — read the active deck from Postgres via `deckId` instead of the mock.

**System prompt additions:**
- Proposal workflow: "You never change the deck directly — changes are pending until the user approves the diff. Say 'proposed', never 'added'."
- Color identity rule + hard-block behavior (only refer to / suggest in-identity cards).
- Deck creation flow + partner support.
- **GOOP MODE block** (injected only when `mode === "goop"`): respond ONLY by calling `show-cards`; zero text; off-topic or nothing legal → `show-cards` with an empty list. TopicGate stays active upstream.

## 6. Left deck panel — `deck-panel.tsx` (→ client component)

- **Deck selector dropdown** (fetches `/api/decks`); selection persisted at `mta:deck:{userId}` — this is the "load deck" action.
- **Commander zone**: 1–2 cards pinned at top, gold border + glow (pulsing `box-shadow` in `--accent-bright`, new `@keyframes mtaGoldGlow`), labeled COMMANDER / PARTNERS.
- **Scrollable list grouped by type**: Creatures → Instants → Sorceries → Artifacts → Enchantments → Planeswalkers → Lands; group headers with counts; rows sorted by cmc; **rarity color-coding** via new CSS vars — common gray, uncommon silver, rare gold, mythic orange (MTG set-symbol colors).
- Commander names + card rows wrapped in `CardHoverPreview` (mouse-over image).
- Data via shared hook **`src/lib/use-deck.ts`** (new): fetches `/api/decks/[deckId]`, module-level cache, invalidated by the `mta:deck-changed` window event.

## 7. Chat UI — `chat.tsx` (modified)

- Sends `deckId` + `mode` in the POST body (read from localStorage at request time — will verify AI SDK v5 `DefaultChatTransport` accepts a body getter; fallback: key the transport on `deckId` like `threadId`).
- **Goop toggle** in the chat header (slime-green when active), persisted at `mta:mode:{userId}`.
- **Hover mentions**: ReactMarkdown `strong` override — bold text matching `CARD_INDEX` renders as `CardHoverPreview`.
- **New `src/components/deck-diff.tsx`** — renders `propose-deck-changes` output: rationale as a "commit message", red `- Card Name {cost}` lines, green `+ Card Name {cost}` lines; **Approve / Reject** buttons while pending → POST resolve route → on success swap to `✓ approved` / `✗ rejected` badge and fire `mta:deck-changed`. On mount, GETs live proposal status so reloaded history shows correct state.
- **New `src/components/goop-grid.tsx`** — renders `show-cards` output: responsive grid of card-image tiles, each with a **green circular + button top-right** (hover scale). Click → `POST /api/decks/[deckId]/cards` → fire `mta:deck-changed`, + flips to disabled ✓. Tiles pre-disabled with ✓ when the card is already in the deck (via `use-deck`). Empty result → single card-back-styled "no cards" placeholder tile.
- **Text suppression in goop**: assistant text parts in any message containing a `showCards` result are not rendered — content-driven, so history stays correct across mode toggles.
- `create-deck` output → card with a **"Load this deck"** button (sets `mta:deck:{userId}` + fires event).
- **`globals.css`**: rarity vars, gold-glow keyframes, hover-preview styles, goop toggle, + button styles.

## 8. Files

**New (15):**
`db/schema.sql` · `src/lib/db.ts` · `src/lib/decks.ts` · `src/lib/use-deck.ts` · `src/lib/mastra/tools/create-deck.ts` · `src/lib/mastra/tools/list-decks.ts` · `src/lib/mastra/tools/propose-deck-changes.ts` · `src/lib/mastra/tools/show-cards.ts` · `src/app/api/decks/route.ts` · `src/app/api/decks/[deckId]/route.ts` · `src/app/api/decks/[deckId]/cards/route.ts` · `src/app/api/decks/[deckId]/proposals/[proposalId]/route.ts` · `src/components/deck-diff.tsx` · `src/components/goop-grid.tsx` · `src/components/card-mention.tsx`

**Modified (10):**
`src/lib/mock-deck.ts` · `src/lib/mastra/agents/deck-agent.ts` · `src/lib/mastra/tools/{lookup-card,list-deck-cards,analyze-deck}.ts` · `src/app/api/chat/route.ts` · `src/app/chat/chat.tsx` · `src/components/deck-panel.tsx` · `src/app/globals.css` · `package.json` · `CLAUDE.md`

## 9. Verification

1. `psql "$DATABASE_URL" -f db/schema.sql` → tables created.
2. `npm run build` + `npm run lint` clean.
3. **Load Deck walkthrough**: first login seeds Atraxa deck → "create a partner deck with Tymna and Kraum" → Load this deck → "propose adding Cyclonic Rift, cut Brainstorm" → diff renders → Approve → panel updates → "add Atraxa to this deck" → hard-blocked (WUBG vs WUBR identity) with agent explaining why → `analyze-deck` reflects approved state.
4. **Images walkthrough**: hover **Sol Ring** in an agent reply → card image; hover panel rows → image.
5. **Goop walkthrough**: toggle goop → "what ramp should I run?" → image grid only, zero prose → + adds card, panel refreshes, + becomes ✓ → off-topic question → "no cards" placeholder → off-color request → never renders in grid.
