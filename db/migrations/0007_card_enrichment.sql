-- Corpus rebuild for retrieval quality (see project memory /
-- .claude/plans/reflective-plotting-brooks.md for the full writeup):
-- short Goop Mode / synergy queries like "ramp" returned near-garbage
-- because a card's embedded text was only type_line + oracle_text -- too
-- thin for the embedding model to place Sol Ring near "ramp". This adds
-- the raw Scryfall facts, rulings, and Scryfall's own crowdsourced
-- functional tags (Oracle Tags) needed to build a real per-card
-- functional description, plus a home for the LLM-generated enrichment
-- layer (archetype tags Scryfall doesn't cover + a plain-English summary).

-- Fuller Scryfall facts -- nullable/defaulted, matches the precedent in
-- 0003_card_extras.sql. Backfilled by scripts/backfill-card-fields.ts.
ALTER TABLE mta_cards ADD COLUMN IF NOT EXISTS keywords TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE mta_cards ADD COLUMN IF NOT EXISTS power TEXT;
ALTER TABLE mta_cards ADD COLUMN IF NOT EXISTS toughness TEXT;
ALTER TABLE mta_cards ADD COLUMN IF NOT EXISTS loyalty TEXT;
ALTER TABLE mta_cards ADD COLUMN IF NOT EXISTS edhrec_rank INTEGER;

CREATE INDEX IF NOT EXISTS mta_cards_keywords_gin_idx ON mta_cards USING gin (keywords);

-- Official Scryfall rulings, one-to-many per card. From the "rulings"
-- bulk-data type at api.scryfall.com/bulk-data.
CREATE TABLE IF NOT EXISTS mta_card_rulings (
  id BIGSERIAL PRIMARY KEY,
  oracle_id UUID NOT NULL REFERENCES mta_cards(oracle_id) ON DELETE CASCADE,
  published_at DATE,
  comment TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS mta_card_rulings_oracle_id_idx ON mta_card_rulings (oracle_id);

-- Scryfall's own crowdsourced functional tags (Tagger project), from the
-- "oracle_tags" bulk-data type. Mechanically precise (ramp, removal,
-- tutor, sacrifice-outlet, draw-engine, ...) but has no concept of
-- EDH-specific archetypes -- that gap is what mta_card_enrichment fills.
CREATE TABLE IF NOT EXISTS mta_card_tags (
  oracle_id UUID NOT NULL REFERENCES mta_cards(oracle_id) ON DELETE CASCADE,
  tag_slug TEXT NOT NULL,
  tag_label TEXT NOT NULL,
  weight TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'scryfall',
  PRIMARY KEY (oracle_id, tag_slug)
);

CREATE INDEX IF NOT EXISTS mta_card_tags_slug_idx ON mta_card_tags (tag_slug);

-- LLM-generated enrichment: free-form archetype/functional tags (not a
-- fixed taxonomy -- lets the model name things Scryfall's tagger doesn't,
-- e.g. stax/voltron/aristocrats) plus a short plain-English functional
-- summary. The summary is what actually fixes short-query embedding
-- recall -- it gives the vector index real Commander-context vocabulary
-- to match against instead of raw oracle text alone.
CREATE TABLE IF NOT EXISTS mta_card_enrichment (
  oracle_id UUID PRIMARY KEY REFERENCES mta_cards(oracle_id) ON DELETE CASCADE,
  functional_tags TEXT[] NOT NULL DEFAULT '{}',
  functional_summary TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mta_card_enrichment_tags_gin_idx ON mta_card_enrichment USING gin (functional_tags);
