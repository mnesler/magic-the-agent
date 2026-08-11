import { auth } from "@clerk/nextjs/server";
import { createDeck, listDecks } from "@/lib/decks/deck-service";
import { errorResponse } from "@/lib/decks/http";

export async function GET() {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  try {
    const decks = await listDecks(userId);
    return Response.json({ decks });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const body = await req.json();
  const { name, commanderCardIds } = body;
  if (typeof name !== "string" || !name.trim()) {
    return new Response("name is required", { status: 400 });
  }
  if (!Array.isArray(commanderCardIds) || commanderCardIds.length === 0) {
    return new Response("commanderCardIds is required", { status: 400 });
  }

  try {
    const deck = await createDeck(userId, name.trim(), commanderCardIds);
    return Response.json({ deck }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
