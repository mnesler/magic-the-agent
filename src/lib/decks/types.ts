import type { ManaColor, MTGCard } from "@/lib/cards/types";

export interface DeckSummary {
  id: string;
  name: string;
  commanders: MTGCard[];
  cardCount: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// A mainboard slot: one entry per distinct card. qty > 1 only for basic
// lands / "any number" cards (see canHaveAnyNumber in card-repo).
export interface DeckCardEntry {
  card: MTGCard;
  qty: number;
}

export interface DeckDetail {
  id: string;
  ownerUserId: string;
  name: string;
  commanders: MTGCard[]; // always qty 1
  cards: DeckCardEntry[]; // mainboard only
  colorIdentity: ManaColor[];
  createdAt: string;
  updatedAt: string;
}

export type ProposalStatus = "pending" | "approved" | "rejected" | "superseded";

export interface ProposalCardEntry {
  cardId: string;
  qty: number;
  reason?: string;
  name: string;
  manaCost: string;
  type: string;
  imageUrl: string;
}

export interface DeckChangeProposal {
  id: string;
  deckId: string;
  proposedByUserId: string;
  threadId: string | null;
  status: ProposalStatus;
  adds: ProposalCardEntry[];
  removes: ProposalCardEntry[];
  summary: string | null;
  createdAt: string;
  resolvedAt: string | null;
}
