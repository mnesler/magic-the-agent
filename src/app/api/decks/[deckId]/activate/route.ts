import { auth } from "@clerk/nextjs/server";
import { setActiveDeck } from "@/lib/decks/deck-service";
import { errorResponse, isUuid } from "@/lib/decks/http";

type Params = { params: Promise<{ deckId: string }> };

export async function POST(_req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;
  if (!isUuid(deckId)) return new Response("Invalid deckId", { status: 400 });

  try {
    await setActiveDeck(userId, deckId);
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
