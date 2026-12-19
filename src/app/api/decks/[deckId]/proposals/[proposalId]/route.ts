import { auth } from "@clerk/nextjs/server";
import { getProposalById } from "@/lib/decks/deck-service";
import { errorResponse, isUuid } from "@/lib/decks/http";

type Params = { params: Promise<{ deckId: string; proposalId: string }> };

// Single-proposal lookup, independent of status -- used to resolve a
// proposal's current state (pending/approved/rejected/superseded) when
// chat history is replayed after a reload. GET /api/decks/[deckId]/proposals
// only ever returns the pending one, which can't answer "what happened to
// this specific proposal."
export async function GET(_req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId, proposalId } = await params;
  if (!isUuid(deckId) || !isUuid(proposalId)) {
    return new Response("Invalid deckId or proposalId", { status: 400 });
  }

  try {
    const proposal = await getProposalById(proposalId, userId, deckId);
    return Response.json({ proposal });
  } catch (err) {
    return errorResponse(err);
  }
}
