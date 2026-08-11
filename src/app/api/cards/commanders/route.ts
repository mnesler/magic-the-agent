import { auth } from "@clerk/nextjs/server";
import { searchCommanderCandidates } from "@/lib/cards/card-repo";
import { errorResponse } from "@/lib/decks/http";

export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? "";
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : undefined;

  try {
    const results = await searchCommanderCandidates(q, limit);
    return Response.json({ results });
  } catch (err) {
    return errorResponse(err);
  }
}
