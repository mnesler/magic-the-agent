import { auth } from "@clerk/nextjs/server";
import { deleteDeck, getDeckDetail, renameDeck } from "@/lib/decks/deck-service";
import { errorResponse } from "@/lib/decks/http";

type Params = { params: Promise<{ deckId: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;

  try {
    const deck = await getDeckDetail(deckId);
    if (deck.ownerUserId !== userId) {
      return new Response("Forbidden", { status: 403 });
    }
    return Response.json({ deck });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;

  const body = await req.json();
  const { name } = body;
  if (typeof name !== "string" || !name.trim()) {
    return new Response("name is required", { status: 400 });
  }

  try {
    const existing = await getDeckDetail(deckId);
    if (existing.ownerUserId !== userId) {
      return new Response("Forbidden", { status: 403 });
    }
    const deck = await renameDeck(deckId, name.trim());
    return Response.json({ deck });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;

  try {
    await deleteDeck(deckId, userId);
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
