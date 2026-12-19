import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { deleteDeck, getDeckDetail, renameDeck } from "@/lib/decks/deck-service";
import { errorResponse, isUuid, parseJsonBody } from "@/lib/decks/http";

type Params = { params: Promise<{ deckId: string }> };

const renameDeckSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(120, "name is too long"),
});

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
    return Response.json({ deck });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;
  if (!isUuid(deckId)) return new Response("Invalid deckId", { status: 400 });

  const body = await parseJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = renameDeckSchema.safeParse(body.data);
  if (!parsed.success) {
    return new Response(parsed.error.issues[0]?.message ?? "Invalid request body", {
      status: 400,
    });
  }

  try {
    const deck = await renameDeck(userId, deckId, parsed.data.name);
    return Response.json({ deck });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;
  if (!isUuid(deckId)) return new Response("Invalid deckId", { status: 400 });

  try {
    await deleteDeck(deckId, userId);
    return new Response(null, { status: 204 });
  } catch (err) {
    return errorResponse(err);
  }
}
