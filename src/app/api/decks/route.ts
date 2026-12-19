import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { createDeck, listDecks } from "@/lib/decks/deck-service";
import { errorResponse, parseJsonBody } from "@/lib/decks/http";

const createDeckSchema = z.object({
  name: z.string().trim().min(1, "name is required").max(120, "name is too long"),
  commanderCardIds: z
    .array(z.string().uuid("commanderCardIds must contain valid UUIDs"))
    .min(1, "commanderCardIds is required")
    .max(2, "A deck can have at most 2 commanders"),
});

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

  const body = await parseJsonBody(req);
  if (!body.ok) return body.response;

  const parsed = createDeckSchema.safeParse(body.data);
  if (!parsed.success) {
    return new Response(parsed.error.issues[0]?.message ?? "Invalid request body", {
      status: 400,
    });
  }

  try {
    const deck = await createDeck(userId, parsed.data.name, parsed.data.commanderCardIds);
    return Response.json({ deck }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
