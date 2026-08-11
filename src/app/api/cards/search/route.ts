import { auth } from "@clerk/nextjs/server";
import { searchCardsByText } from "@/lib/cards/card-repo";
import { errorResponse } from "@/lib/decks/http";
import type { ManaColor } from "@/lib/cards/types";

export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const url = new URL(req.url);
  const q = url.searchParams.get("q");
  if (!q) return new Response("q is required", { status: 400 });

  const colorIdentityParam = url.searchParams.get("colorIdentity");
  const colorIdentity = colorIdentityParam
    ? (colorIdentityParam.split("") as ManaColor[])
    : undefined;
  const excludeIdsParam = url.searchParams.get("excludeIds");
  const excludeIds = excludeIdsParam ? excludeIdsParam.split(",").filter(Boolean) : undefined;
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : undefined;

  try {
    const results = await searchCardsByText(q, { colorIdentity, excludeIds, limit });
    return Response.json({ results });
  } catch (err) {
    return errorResponse(err);
  }
}
