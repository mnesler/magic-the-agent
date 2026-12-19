import { auth } from "@clerk/nextjs/server";
import { rejectProposal } from "@/lib/decks/deck-service";
import { errorResponse, isUuid } from "@/lib/decks/http";

type Params = { params: Promise<{ deckId: string; proposalId: string }> };

export async function POST(_req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId, proposalId } = await params;
  if (!isUuid(deckId) || !isUuid(proposalId)) {
    return new Response("Invalid deckId or proposalId", { status: 400 });
  }

  try {
    await rejectProposal(proposalId, userId, deckId);
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
