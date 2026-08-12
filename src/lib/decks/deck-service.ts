import type { PoolClient } from "pg";
import { pool } from "@/lib/db/pool";
import {
  getCardById,
  getCardByName,
  getCardsByIds,
  isCommanderEligible,
} from "@/lib/cards/card-repo";
import type { MTGCard } from "@/lib/cards/types";
import { SAMPLE_DECK_SEED } from "./sample-deck-seed";
import { parseDecklistText } from "./decklist-parser";
import { getColorIdentity, isWithinColorIdentity } from "./color-identity";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";
import type {
  DeckChangeProposal,
  DeckDetail,
  DeckSummary,
  ProposalCardEntry,
  ProposalStatus,
} from "./types";

async function requireCard(cardId: string): Promise<MTGCard> {
  const card = await getCardById(cardId);
  if (!card) {
    throw new ValidationError(`Unknown card id: ${cardId}`);
  }
  return card;
}

async function loadDeckCardRows(
  client: PoolClient | typeof pool,
  deckId: string,
): Promise<{ cardId: string; role: "commander" | "mainboard" }[]> {
  const { rows } = await client.query(
    `SELECT card_id, role FROM mta_deck_cards WHERE deck_id = $1`,
    [deckId],
  );
  return rows.map((r) => ({ cardId: r.card_id as string, role: r.role }));
}

// Throws if any card_id can't be resolved -- used when loading a deck the
// user is about to actively work with (getDeckDetail/getActiveDeck), where
// a silently-dropped mainboard card would be a worse surprise than a clear
// error.
async function hydrateCardRowsStrict(
  cardRows: { cardId: string; role: "commander" | "mainboard" }[],
): Promise<{ commanders: MTGCard[]; cards: MTGCard[] }> {
  const cardMap = await getCardsByIds(cardRows.map((r) => r.cardId));
  const commanders: MTGCard[] = [];
  const cards: MTGCard[] = [];
  for (const row of cardRows) {
    const card = cardMap.get(row.cardId);
    if (!card) throw new ValidationError(`Unknown card id: ${row.cardId}`);
    if (row.role === "commander") commanders.push(card);
    else cards.push(card);
  }
  return { commanders, cards };
}

async function buildDeckDetail(
  client: PoolClient | typeof pool,
  deckRow: {
    id: string;
    owner_user_id: string;
    name: string;
    created_at: Date;
    updated_at: Date;
  },
): Promise<DeckDetail> {
  const cardRows = await loadDeckCardRows(client, deckRow.id);
  const { commanders, cards } = await hydrateCardRowsStrict(cardRows);

  return {
    id: deckRow.id,
    ownerUserId: deckRow.owner_user_id,
    name: deckRow.name,
    commanders,
    cards,
    colorIdentity: getColorIdentity(commanders),
    createdAt: deckRow.created_at.toISOString(),
    updatedAt: deckRow.updated_at.toISOString(),
  };
}

interface RawProposalEntry {
  cardId: string;
  reason?: string;
}

interface RawProposal {
  id: string;
  deckId: string;
  proposedByUserId: string;
  threadId: string | null;
  status: ProposalStatus;
  adds: RawProposalEntry[];
  removes: RawProposalEntry[];
  summary: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

function proposalFromRow(row: any): RawProposal {
  return {
    id: row.id,
    deckId: row.deck_id,
    proposedByUserId: row.proposed_by_user_id,
    threadId: row.thread_id,
    status: row.status,
    adds: row.adds ?? [],
    removes: row.removes ?? [],
    summary: row.summary,
    createdAt: row.created_at.toISOString(),
    resolvedAt: row.resolved_at ? row.resolved_at.toISOString() : null,
  };
}

// Attaches display fields (name/manaCost/type/imageUrl) to a raw proposal's
// add/remove entries in one batch lookup, so callers (the propose-deck-
// changes tool, the deck panel's diff view) never need a lookup of their
// own.
async function hydrateProposal(raw: RawProposal): Promise<DeckChangeProposal> {
  const ids = [...raw.adds.map((a) => a.cardId), ...raw.removes.map((r) => r.cardId)];
  const cardMap = await getCardsByIds(ids);
  const hydrate = (entry: RawProposalEntry): ProposalCardEntry => {
    const card = cardMap.get(entry.cardId);
    return {
      cardId: entry.cardId,
      reason: entry.reason,
      name: card?.name ?? entry.cardId,
      manaCost: card?.manaCost ?? "",
      type: card?.type ?? "",
      imageUrl: card?.imageUrl ?? "",
    };
  };
  return {
    id: raw.id,
    deckId: raw.deckId,
    proposedByUserId: raw.proposedByUserId,
    threadId: raw.threadId,
    status: raw.status,
    adds: raw.adds.map(hydrate),
    removes: raw.removes.map(hydrate),
    summary: raw.summary,
    createdAt: raw.createdAt,
    resolvedAt: raw.resolvedAt,
  };
}

export async function listDecks(userId: string): Promise<DeckSummary[]> {
  const { rows: deckRows } = await pool.query(
    `SELECT d.id, d.name, d.created_at, d.updated_at,
            (ad.deck_id IS NOT NULL) AS is_active
     FROM mta_decks d
     LEFT JOIN mta_active_deck ad
       ON ad.deck_id = d.id AND ad.user_id = d.owner_user_id
     WHERE d.owner_user_id = $1
     ORDER BY d.updated_at DESC`,
    [userId],
  );
  if (deckRows.length === 0) return [];

  const deckIds = deckRows.map((r) => r.id);
  const { rows: cardRows } = await pool.query(
    `SELECT deck_id, card_id, role FROM mta_deck_cards WHERE deck_id = ANY($1::uuid[])`,
    [deckIds],
  );
  const cardMap = await getCardsByIds(cardRows.map((r) => r.card_id));
  const byDeck = new Map<string, { cardId: string; role: string }[]>();
  for (const row of cardRows) {
    const list = byDeck.get(row.deck_id) ?? [];
    list.push({ cardId: row.card_id, role: row.role });
    byDeck.set(row.deck_id, list);
  }

  return deckRows.map((row) => {
    const rows = byDeck.get(row.id) ?? [];
    // Summary listing is lenient about unresolvable card ids (e.g. a
    // not-yet-remapped Phase 1 row) rather than failing the whole list.
    const commanders = rows
      .filter((r) => r.role === "commander")
      .map((r) => cardMap.get(r.cardId))
      .filter((c): c is MTGCard => !!c);
    return {
      id: row.id,
      name: row.name,
      commanders,
      cardCount: rows.filter((r) => r.role === "mainboard").length,
      isActive: row.is_active,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  });
}

export async function getDeckDetail(deckId: string): Promise<DeckDetail> {
  const { rows } = await pool.query(`SELECT * FROM mta_decks WHERE id = $1`, [
    deckId,
  ]);
  if (rows.length === 0) throw new NotFoundError("Deck not found");
  return buildDeckDetail(pool, rows[0]);
}

export async function createDeck(
  userId: string,
  name: string,
  commanderCardIds: string[],
): Promise<DeckDetail> {
  if (commanderCardIds.length < 1 || commanderCardIds.length > 2) {
    throw new ValidationError("A deck needs 1 or 2 commanders");
  }
  const cardMap = await getCardsByIds(commanderCardIds);
  const commanders = commanderCardIds.map((id) => {
    const card = cardMap.get(id);
    if (!card) throw new ValidationError(`Unknown card id: ${id}`);
    if (!isCommanderEligible(card)) {
      throw new ValidationError(`${card.name} is not commander-eligible`);
    }
    return card;
  });
  if (new Set(commanders.map((c) => c.id)).size !== commanders.length) {
    throw new ValidationError("Commanders must be distinct cards");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `INSERT INTO mta_decks (owner_user_id, name) VALUES ($1, $2) RETURNING *`,
      [userId, name],
    );
    const deckRow = rows[0];
    for (const commander of commanders) {
      await client.query(
        `INSERT INTO mta_deck_cards (deck_id, card_id, role) VALUES ($1, $2, 'commander')`,
        [deckRow.id, commander.id],
      );
    }
    // A freshly created deck becomes the user's active one -- otherwise the
    // deck panel and the agent's system prompt keep referencing whatever
    // was active before, which reads as "the agent ignored my new deck."
    await client.query(
      `INSERT INTO mta_active_deck (user_id, deck_id) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET deck_id = EXCLUDED.deck_id, updated_at = now()`,
      [userId, deckRow.id],
    );
    await client.query("COMMIT");
    return buildDeckDetail(pool, deckRow);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function renameDeck(
  deckId: string,
  name: string,
): Promise<DeckDetail> {
  const { rows } = await pool.query(
    `UPDATE mta_decks SET name = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [name, deckId],
  );
  if (rows.length === 0) throw new NotFoundError("Deck not found");
  return buildDeckDetail(pool, rows[0]);
}

// Ensures the user has an active deck pointer if they have any decks left --
// used both after delete (fallback) and by getActiveDeck (auto-seed).
async function ensureActivePointer(
  client: PoolClient,
  userId: string,
): Promise<string | null> {
  const { rows: existing } = await client.query(
    `SELECT deck_id FROM mta_active_deck WHERE user_id = $1`,
    [userId],
  );
  if (existing.length > 0) return existing[0].deck_id;

  const { rows: candidates } = await client.query(
    `SELECT id FROM mta_decks WHERE owner_user_id = $1 ORDER BY updated_at DESC LIMIT 1`,
    [userId],
  );
  if (candidates.length === 0) return null;

  const deckId = candidates[0].id;
  await client.query(
    `INSERT INTO mta_active_deck (user_id, deck_id) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET deck_id = EXCLUDED.deck_id, updated_at = now()`,
    [userId, deckId],
  );
  return deckId;
}

export async function deleteDeck(deckId: string, userId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT owner_user_id FROM mta_decks WHERE id = $1 FOR UPDATE`,
      [deckId],
    );
    if (rows.length === 0) throw new NotFoundError("Deck not found");
    if (rows[0].owner_user_id !== userId) {
      throw new ForbiddenError("You do not own this deck");
    }

    await client.query(`DELETE FROM mta_decks WHERE id = $1`, [deckId]);
    // Cascades mta_deck_cards, mta_deck_change_proposals, and the active
    // pointer if it pointed here. Re-establish a fallback active deck.
    await ensureActivePointer(client, userId);

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function setActiveDeck(userId: string, deckId: string): Promise<void> {
  const { rows } = await pool.query(
    `SELECT owner_user_id FROM mta_decks WHERE id = $1`,
    [deckId],
  );
  if (rows.length === 0) throw new NotFoundError("Deck not found");
  if (rows[0].owner_user_id !== userId) {
    throw new ForbiddenError("You do not own this deck");
  }
  await pool.query(
    `INSERT INTO mta_active_deck (user_id, deck_id) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET deck_id = EXCLUDED.deck_id, updated_at = now()`,
    [userId, deckId],
  );
}

export async function getActiveDeck(userId: string): Promise<DeckDetail | null> {
  const { rows } = await pool.query(
    `SELECT deck_id FROM mta_active_deck WHERE user_id = $1`,
    [userId],
  );
  if (rows.length > 0) {
    return getDeckDetail(rows[0].deck_id);
  }

  // No active deck yet -- auto-seed one from the sample deck. An advisory
  // lock (keyed by userId) serializes concurrent first-requests for the
  // same user so we never create two seed decks in a race.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [userId]);

    const { rows: recheck } = await client.query(
      `SELECT deck_id FROM mta_active_deck WHERE user_id = $1`,
      [userId],
    );
    if (recheck.length > 0) {
      await client.query("COMMIT");
      return getDeckDetail(recheck[0].deck_id);
    }

    const { rows: deckRows } = await client.query(
      `INSERT INTO mta_decks (owner_user_id, name) VALUES ($1, $2) RETURNING *`,
      [userId, SAMPLE_DECK_SEED.name],
    );
    const deckRow = deckRows[0];
    for (const name of SAMPLE_DECK_SEED.commanderNames) {
      const card = await getCardByName(name);
      if (!card) {
        console.warn(`[seed] commander not found in mta_cards: ${name}`);
        continue;
      }
      await client.query(
        `INSERT INTO mta_deck_cards (deck_id, card_id, role) VALUES ($1, $2, 'commander')`,
        [deckRow.id, card.id],
      );
    }
    for (const name of SAMPLE_DECK_SEED.cardNames) {
      const card = await getCardByName(name);
      if (!card) {
        console.warn(`[seed] card not found in mta_cards: ${name}`);
        continue;
      }
      await client.query(
        `INSERT INTO mta_deck_cards (deck_id, card_id, role) VALUES ($1, $2, 'mainboard')`,
        [deckRow.id, card.id],
      );
    }
    await client.query(
      `INSERT INTO mta_active_deck (user_id, deck_id) VALUES ($1, $2)`,
      [userId, deckRow.id],
    );

    await client.query("COMMIT");
    return buildDeckDetail(pool, deckRow);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function proposeChanges(args: {
  deckId: string;
  userId: string;
  threadId?: string;
  adds: { cardId: string; reason?: string }[];
  removes: { cardId: string; reason?: string }[];
  summary?: string;
}): Promise<{
  proposal: DeckChangeProposal;
  rejectedAdds: { cardId: string; reason: string }[];
}> {
  const deck = await getDeckDetail(args.deckId);
  const inDeckIds = new Set([
    ...deck.commanders.map((c) => c.id),
    ...deck.cards.map((c) => c.id),
  ]);

  const addCardMap = await getCardsByIds(args.adds.map((a) => a.cardId));
  const rejectedAdds: { cardId: string; reason: string }[] = [];
  const acceptedAdds: RawProposalEntry[] = [];
  for (const add of args.adds) {
    const card = addCardMap.get(add.cardId);
    if (!card) {
      rejectedAdds.push({ cardId: add.cardId, reason: "Unknown card" });
      continue;
    }
    if (inDeckIds.has(card.id)) {
      rejectedAdds.push({ cardId: add.cardId, reason: "Already in the deck" });
      continue;
    }
    if (!isWithinColorIdentity(card, deck.colorIdentity)) {
      rejectedAdds.push({
        cardId: add.cardId,
        reason: "Outside the commander's color identity",
      });
      continue;
    }
    acceptedAdds.push({ cardId: card.id, reason: add.reason });
  }

  const mainboardIds = new Set(deck.cards.map((c) => c.id));
  const acceptedRemoves = args.removes.filter((r) => mainboardIds.has(r.cardId));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE mta_deck_change_proposals SET status = 'superseded', resolved_at = now()
       WHERE deck_id = $1 AND status = 'pending'`,
      [args.deckId],
    );
    const { rows } = await client.query(
      `INSERT INTO mta_deck_change_proposals
         (deck_id, proposed_by_user_id, thread_id, adds, removes, summary)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
       RETURNING *`,
      [
        args.deckId,
        args.userId,
        args.threadId ?? null,
        JSON.stringify(acceptedAdds),
        JSON.stringify(acceptedRemoves),
        args.summary ?? null,
      ],
    );
    await client.query("COMMIT");
    const proposal = await hydrateProposal(proposalFromRow(rows[0]));
    return { proposal, rejectedAdds };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function getPendingProposal(
  deckId: string,
): Promise<DeckChangeProposal | null> {
  const { rows } = await pool.query(
    `SELECT * FROM mta_deck_change_proposals WHERE deck_id = $1 AND status = 'pending' LIMIT 1`,
    [deckId],
  );
  if (rows.length === 0) return null;
  return hydrateProposal(proposalFromRow(rows[0]));
}

async function resolveProposalGuarded(
  client: PoolClient,
  proposalId: string,
  userId: string,
): Promise<{ proposal: RawProposal; deckId: string }> {
  const { rows } = await client.query(
    `SELECT p.*, d.owner_user_id
     FROM mta_deck_change_proposals p
     JOIN mta_decks d ON d.id = p.deck_id
     WHERE p.id = $1
     FOR UPDATE OF p`,
    [proposalId],
  );
  if (rows.length === 0) throw new NotFoundError("Proposal not found");
  if (rows[0].owner_user_id !== userId) {
    throw new ForbiddenError("You do not own this deck");
  }
  if (rows[0].status !== "pending") {
    throw new ConflictError("Proposal has already been resolved");
  }
  return { proposal: proposalFromRow(rows[0]), deckId: rows[0].deck_id };
}

export async function approveProposal(
  proposalId: string,
  userId: string,
): Promise<DeckDetail> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { proposal, deckId } = await resolveProposalGuarded(
      client,
      proposalId,
      userId,
    );

    for (const add of proposal.adds) {
      await client.query(
        `INSERT INTO mta_deck_cards (deck_id, card_id, role) VALUES ($1, $2, 'mainboard')
         ON CONFLICT (deck_id, card_id) DO NOTHING`,
        [deckId, add.cardId],
      );
    }
    for (const remove of proposal.removes) {
      await client.query(
        `DELETE FROM mta_deck_cards WHERE deck_id = $1 AND card_id = $2 AND role = 'mainboard'`,
        [deckId, remove.cardId],
      );
    }
    await client.query(
      `UPDATE mta_deck_change_proposals SET status = 'approved', resolved_at = now() WHERE id = $1`,
      [proposalId],
    );
    await client.query(`UPDATE mta_decks SET updated_at = now() WHERE id = $1`, [
      deckId,
    ]);

    await client.query("COMMIT");
    return getDeckDetail(deckId);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function rejectProposal(
  proposalId: string,
  userId: string,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await resolveProposalGuarded(client, proposalId, userId);
    await client.query(
      `UPDATE mta_deck_change_proposals SET status = 'rejected', resolved_at = now() WHERE id = $1`,
      [proposalId],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function quickAddCard(args: {
  deckId: string;
  userId: string;
  cardId: string;
}): Promise<DeckDetail> {
  const deck = await getDeckDetail(args.deckId);
  if (deck.ownerUserId !== args.userId) {
    throw new ForbiddenError("You do not own this deck");
  }
  const card = await requireCard(args.cardId);
  const inDeckIds = new Set([
    ...deck.commanders.map((c) => c.id),
    ...deck.cards.map((c) => c.id),
  ]);
  if (inDeckIds.has(card.id)) {
    throw new ValidationError("Already in the deck");
  }
  if (!isWithinColorIdentity(card, deck.colorIdentity)) {
    throw new ValidationError("Outside the commander's color identity");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO mta_deck_change_proposals
         (deck_id, proposed_by_user_id, status, adds, removes, summary, resolved_at)
       VALUES ($1, $2, 'approved', $3::jsonb, '[]'::jsonb, $4, now())`,
      [args.deckId, args.userId, JSON.stringify([{ cardId: card.id }]), "Goop Mode quick add"],
    );
    await client.query(
      `INSERT INTO mta_deck_cards (deck_id, card_id, role) VALUES ($1, $2, 'mainboard')
       ON CONFLICT (deck_id, card_id) DO NOTHING`,
      [args.deckId, card.id],
    );
    await client.query(`UPDATE mta_decks SET updated_at = now() WHERE id = $1`, [
      args.deckId,
    ]);
    await client.query("COMMIT");
    return getDeckDetail(args.deckId);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export interface ImportDecklistResult {
  deck: DeckDetail;
  resolvedCount: number;
  unresolvedNames: string[];
  droppedOffColor: string[];
}

// Bulk-creates a deck from a pasted plain-text decklist. Cards are inserted
// directly (not routed through proposeChanges) since this is a one-shot
// import the user explicitly asked for, not an agent suggestion awaiting
// approval. Off-color cards are silently dropped and reported back, rather
// than failing the whole import over a handful of stray entries.
export async function importDecklist(
  userId: string,
  name: string,
  rawText: string,
): Promise<ImportDecklistResult> {
  const parsed = parseDecklistText(rawText);
  const unresolvedNames: string[] = [];

  let commanderIds: string[] = [];
  for (const n of parsed.commanderNames.slice(0, 2)) {
    const card = await getCardByName(n);
    if (card && isCommanderEligible(card)) {
      commanderIds.push(card.id);
    } else {
      unresolvedNames.push(n);
    }
  }

  // No explicit "Commander:" section (or it didn't resolve) -- best-effort
  // guess: the first commander-eligible card found in the mainboard list.
  if (commanderIds.length === 0) {
    for (const n of parsed.cardNames) {
      const card = await getCardByName(n);
      if (card && isCommanderEligible(card)) {
        commanderIds = [card.id];
        break;
      }
    }
  }

  if (commanderIds.length === 0) {
    throw new ValidationError(
      "Couldn't identify a commander in this list -- add a \"Commander:\" line above it, or make sure the commander's name is spelled exactly.",
    );
  }

  const deck = await createDeck(userId, name, commanderIds);
  const commanderIdSet = new Set(commanderIds);

  const droppedOffColor: string[] = [];
  let resolvedCount = commanderIds.length;

  for (const n of parsed.cardNames) {
    const card = await getCardByName(n);
    if (!card) {
      unresolvedNames.push(n);
      continue;
    }
    if (commanderIdSet.has(card.id)) continue; // already seated as commander
    if (!isWithinColorIdentity(card, deck.colorIdentity)) {
      droppedOffColor.push(card.name);
      continue;
    }
    await pool.query(
      `INSERT INTO mta_deck_cards (deck_id, card_id, role) VALUES ($1, $2, 'mainboard')
       ON CONFLICT (deck_id, card_id) DO NOTHING`,
      [deck.id, card.id],
    );
    resolvedCount++;
  }

  const finalDeck = await getDeckDetail(deck.id);
  return { deck: finalDeck, resolvedCount, unresolvedNames, droppedOffColor };
}
