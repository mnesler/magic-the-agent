import { auth } from "@clerk/nextjs/server";
import { getActiveDeckReadOnly } from "@/lib/decks/deck-service";
import { errorResponse } from "@/lib/decks/http";

export async function GET() {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  try {
    const deck = await getActiveDeckReadOnly(userId);
    return Response.json({ deck });
  } catch (err) {
    return errorResponse(err);
  }
}
