-- EDHREC commander synergy data, lazy-fetched per commander the first time
-- a user asks (see src/lib/cards/synergy-repo.ts) and cached here. Rows are
-- keyed by mta_cards oracle_ids -- EDHREC's own card ids are NOT Scryfall
-- oracle_ids, so the fetch resolves cards by name and drops any it can't
-- resolve (recorded in unresolved_names for debugging).

CREATE TABLE IF NOT EXISTS mta_commander_synergy (
  commander_oracle_id UUID NOT NULL REFERENCES mta_cards(oracle_id) ON DELETE CASCADE,
  card_oracle_id UUID NOT NULL REFERENCES mta_cards(oracle_id) ON DELETE CASCADE,
  -- EDHREC cardlist the card came from (highsynergycards, topcards,
  -- gamechangers, creatures, ...). A card appearing in several lists keeps
  -- the most informative one (see CARDLIST_PRIORITY in synergy-repo.ts).
  category TEXT NOT NULL,
  -- EDHREC synergy: how much more often this card appears in this
  -- commander's decks than in other decks that could run it (-1..1-ish).
  synergy_score REAL NOT NULL DEFAULT 0,
  -- Fraction of this commander's decks that run the card (0..1).
  inclusion_rate REAL NOT NULL DEFAULT 0,
  num_decks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (commander_oracle_id, card_oracle_id)
);

CREATE INDEX IF NOT EXISTS mta_commander_synergy_rank_idx
  ON mta_commander_synergy (commander_oracle_id, synergy_score DESC);

-- One row per commander we have attempted to fetch -- the lazy-fetch cache
-- control. 'not_found' (no EDHREC page for this commander) is cached too,
-- so obscure commanders don't trigger a network round trip on every ask.
CREATE TABLE IF NOT EXISTS mta_commander_synergy_fetches (
  commander_oracle_id UUID PRIMARY KEY REFERENCES mta_cards(oracle_id) ON DELETE CASCADE,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL CHECK (status IN ('ok', 'not_found', 'error')),
  total_decks INTEGER,
  unresolved_names TEXT[] NOT NULL DEFAULT '{}'
);
