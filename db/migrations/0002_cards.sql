-- Real Scryfall card catalog (Phase 2). oracle_id is Scryfall's stable
-- per-unique-card UUID (one row per card, independent of printing/set) --
-- this is the id used going forward by mta_deck_cards.card_id, replacing
-- Phase 1's ad-hoc slugs (see scripts/remap-deck-cards.mjs). No FK to
-- mta_deck_cards is added: that column stays TEXT and app-validated, same
-- as documented in 0001_deck_schema.sql, since not every existing row is
-- remapped to a UUID at migration time.

CREATE TABLE IF NOT EXISTS mta_cards (
  oracle_id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  mana_cost TEXT NOT NULL DEFAULT '',
  cmc NUMERIC NOT NULL DEFAULT 0,
  colors TEXT[] NOT NULL DEFAULT '{}',           -- mana cost colors only
  color_identity TEXT[] NOT NULL DEFAULT '{}',   -- the correct field for Commander legality
  type_line TEXT NOT NULL DEFAULT '',
  oracle_text TEXT NOT NULL DEFAULT '',
  rarity TEXT NOT NULL DEFAULT 'common'
    CHECK (rarity IN ('common', 'uncommon', 'rare', 'mythic')),
  image_url TEXT,
  is_commander_eligible BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Exact-name lookup (getCardByName), case-insensitive.
CREATE UNIQUE INDEX IF NOT EXISTS mta_cards_name_lower_idx ON mta_cards (lower(name));

-- Fuzzy/partial name search for lookup-card and the commander picker.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS mta_cards_name_trgm_idx ON mta_cards USING gin (name gin_trgm_ops);

-- Color-identity containment queries.
CREATE INDEX IF NOT EXISTS mta_cards_color_identity_gin_idx ON mta_cards USING gin (color_identity);

-- Fast filter for the commander picker (~2000 of ~30000 rows).
CREATE INDEX IF NOT EXISTS mta_cards_commander_eligible_idx ON mta_cards (is_commander_eligible)
  WHERE is_commander_eligible;

-- The pgvector extension and the vector index itself are NOT created here --
-- @mastra/pg's PgVector.createIndex() (see src/lib/mastra/vector.ts) issues
-- `CREATE EXTENSION IF NOT EXISTS vector` and its own table lazily, on first
-- call from the ingest script. Keeping this migration purely relational.
