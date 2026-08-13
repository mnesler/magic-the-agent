-- Fix commander eligibility in both directions. The old ingest regex
-- ^Legendary (Creature|Planeswalker) missed "Legendary Artifact Creature"
-- style rows (Sharuum, Sen Triplets, ...) and wrongly flagged every
-- legendary planeswalker, though only ones whose text says "can be your
-- commander" are legal commanders.
--
-- MUST stay semantically identical to isCommanderEligible() in
-- src/lib/cards/card-repo.ts and the ingest-time flag in
-- scripts/ingest-cards.ts.
UPDATE mta_cards SET is_commander_eligible =
     (type_line ~ '^Legendary' AND type_line ~ 'Creature')
  OR (oracle_text ~* 'can be your commander');
