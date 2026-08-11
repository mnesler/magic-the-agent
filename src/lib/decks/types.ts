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

export interface DeckDetail {
  id: string;
  ownerUserId: string;
  name: string;
  commanders: MTGCard[];
  cards: MTGCard[]; // mainboard only
  colorIdentity: ManaColor[];
  createdAt: string;
  updatedAt: string;
}

export type ProposalStatus = "pending" | "approved" | "rejected" | "superseded";

export interface ProposalCardEntry {
  cardId: string;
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
