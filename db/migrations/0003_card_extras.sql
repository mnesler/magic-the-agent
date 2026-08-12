-- Additive fields for the mana-base checker and price-aware tools.
-- Both nullable/defaulted so existing rows stay valid until the backfill
-- script (scripts/backfill-card-fields.ts) populates them.

ALTER TABLE mta_cards ADD COLUMN IF NOT EXISTS produced_mana TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE mta_cards ADD COLUMN IF NOT EXISTS price_usd NUMERIC;

CREATE INDEX IF NOT EXISTS mta_cards_produced_mana_gin_idx ON mta_cards USING gin (produced_mana);
CREATE INDEX IF NOT EXISTS mta_cards_price_usd_idx ON mta_cards (price_usd) WHERE price_usd IS NOT NULL;
