-- This app owns everything prefixed mta_. Does not touch the legacy
-- mtg-backend's tables sharing this database.

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- gen_random_uuid()

CREATE TABLE IF NOT EXISTS mta_decks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id TEXT NOT NULL,           -- Clerk userId
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mta_decks_owner_idx ON mta_decks(owner_user_id);

-- One active deck per user. A separate pointer table (not a column/flag on
-- mta_decks) because "active" is a property of the user, not the deck --
-- switching is a single upsert instead of flipping booleans on two rows.
CREATE TABLE IF NOT EXISTS mta_active_deck (
  user_id TEXT PRIMARY KEY,
  deck_id UUID NOT NULL REFERENCES mta_decks(id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- card_id references MTGCard.id from the static in-code pool
-- (src/lib/mock-deck.ts) -- no DB foreign key, since no card catalog table
-- exists yet (real card data is Phase 2). Validated in the app layer.
CREATE TABLE IF NOT EXISTS mta_deck_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id UUID NOT NULL REFERENCES mta_decks(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'mainboard' CHECK (role IN ('commander', 'mainboard')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (deck_id, card_id)
);
CREATE INDEX IF NOT EXISTS mta_deck_cards_deck_idx ON mta_deck_cards(deck_id);
CREATE INDEX IF NOT EXISTS mta_deck_cards_role_idx ON mta_deck_cards(deck_id, role);

-- Git-like pending diff, awaiting one batch approve/reject (or, for
-- Goop Mode quick-add, created already approved -- see deck-service.ts).
CREATE TABLE IF NOT EXISTS mta_deck_change_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id UUID NOT NULL REFERENCES mta_decks(id) ON DELETE CASCADE,
  proposed_by_user_id TEXT NOT NULL,
  thread_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'superseded')),
  adds JSONB NOT NULL DEFAULT '[]',      -- [{ "cardId": "..." }]
  removes JSONB NOT NULL DEFAULT '[]',   -- [{ "cardId": "..." }]
  summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS mta_proposals_deck_idx ON mta_deck_change_proposals(deck_id);
CREATE UNIQUE INDEX IF NOT EXISTS mta_proposals_one_pending_per_deck
  ON mta_deck_change_proposals(deck_id) WHERE status = 'pending';
