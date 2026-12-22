-- Covering indexes for findCombosForDeck() (src/lib/cards/combo-repo.ts).
-- Preprod has 121k combos (180 MB heap) and 430k combo_cards on db-f1-micro;
-- these let combo_owned and the piece_count/popularity filter run as
-- index-only scans before fetching full rows for the top 300 candidates.
-- Guarded so environments without the combo tables still migrate cleanly.
DO $$
BEGIN
  IF to_regclass('public.combo_cards') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS mta_combo_cards_oracle_id_idx
      ON combo_cards (oracle_id, combo_id);
  END IF;
  IF to_regclass('public.combos') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS mta_combos_id_piece_count_pop_idx
      ON combos (id, piece_count, popularity);
  END IF;
END
$$;
