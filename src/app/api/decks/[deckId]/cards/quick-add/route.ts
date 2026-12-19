import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { quickAddCard } from "@/lib/decks/deck-service";
import { errorResponse, isUuid, parseJsonBody } from "@/lib/decks/http";

type Params = { params: Promise<{ deckId: string }> };

const quickAddSchema = z.object({
  cardId: z.string().uuid("cardId must be a valid UUID"),
});

export async function POST(req: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });
  const { deckId } = await params;
  if (!isUuid(deckId)) return new Response("Invalid deckId", { status: 400 });

  const body = await parseJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = quickAddSchema.safeParse(body.data);
  if (!parsed.success) {
    return new Response(parsed.error.issues[0]?.message ?? "cardId is required", {
      status: 400,
    });
  }

  try {
    const deck = await quickAddCard({ deckId, userId, cardId: parsed.data.cardId });
    return Response.json({ deck });
  } catch (err) {
    return errorResponse(err);
  }
}
