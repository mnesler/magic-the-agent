-- findCombosForDeck() (src/lib/cards/combo-repo.ts) filters the legacy
-- Commander Spellbook tables by `combo_cards.oracle_id = ANY(...)` and
-- `combo_cards.combo_id IN/ANY(...)`. Those tables were created by the old
-- mtg-backend and are not guaranteed to have indexes on either column, which
-- turns every combo lookup (find-combos, suggest-cards, fill-deck) into
-- sequential scans that can run into PG_STATEMENT_TIMEOUT_MS.
-- Guarded so environments without the legacy tables still migrate cleanly.
DO $$
BEGIN
  IF to_regclass('public.combo_cards') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS mta_combo_cards_oracle_id_idx ON combo_cards (oracle_id, combo_id);
    CREATE INDEX IF NOT EXISTS mta_combo_cards_combo_id_idx ON combo_cards (combo_id);
  END IF;
END
$$;
