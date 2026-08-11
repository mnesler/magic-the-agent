import { auth } from "@clerk/nextjs/server";
import { quickAddCard } from "@/lib/decks/deck-service";
import { errorResponse } from "@/lib/decks/http";

type Params = { params: Promise<{ deckId: string }> };

export async function POST(req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;

  const body = await req.json();
  const { cardId } = body;
  if (typeof cardId !== "string" || !cardId) {
    return new Response("cardId is required", { status: 400 });
  }

  try {
    const deck = await quickAddCard({ deckId, userId, cardId });
    return Response.json({ deck });
  } catch (err) {
    return errorResponse(err);
  }
}
