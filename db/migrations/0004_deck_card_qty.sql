-- Card quantities. One row per (deck, card) stays the invariant -- the
-- UNIQUE(deck_id, card_id) constraint is kept on purpose so every existing
-- ON CONFLICT upsert path keeps working; multiple copies are a qty bump,
-- not extra rows. qty > 1 is only ever legal for basic lands and
-- "a deck can have any number" cards (enforced in deck-service, not here).
ALTER TABLE mta_deck_cards
  ADD COLUMN IF NOT EXISTS qty INTEGER NOT NULL DEFAULT 1 CHECK (qty >= 1);
