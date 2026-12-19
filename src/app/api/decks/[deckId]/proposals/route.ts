import { auth } from "@clerk/nextjs/server";
import { getDeckDetail, getPendingProposal } from "@/lib/decks/deck-service";
import { errorResponse, isUuid } from "@/lib/decks/http";

type Params = { params: Promise<{ deckId: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;
  if (!isUuid(deckId)) return new Response("Invalid deckId", { status: 400 });

  try {
    const deck = await getDeckDetail(deckId);
    if (deck.ownerUserId !== userId) {
      return new Response("Forbidden", { status: 403 });
    }
    const proposal = await getPendingProposal(deckId);
    return Response.json({ proposal });
  } catch (err) {
    return errorResponse(err);
  }
}
