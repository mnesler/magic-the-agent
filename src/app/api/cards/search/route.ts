import { auth } from "@clerk/nextjs/server";
import { searchCardsByText } from "@/lib/cards/card-repo";
import { errorResponse } from "@/lib/decks/http";
import { createSlidingWindowLimiter } from "@/lib/http/rate-limit";
import type { ManaColor } from "@/lib/cards/types";

const MAX_QUERY_LEN = 300;
const MAX_LIMIT = 30;
const VALID_COLORS = new Set<string>(["W", "U", "B", "R", "G", "C"]);

// Guards paid OpenRouter embedding calls + pgvector queries on this endpoint.
const searchRateLimiter = createSlidingWindowLimiter({
  windowMs: 60_000,
  maxRequests: 30,
});

export async function GET(req: Request) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const rateLimit = searchRateLimiter.check(userId);
  if (!rateLimit.allowed) {
    return new Response("Too many requests -- slow down.", {
      status: 429,
      headers: { "Retry-After": String(rateLimit.retryAfterSec) },
    });
  }

  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim();
  if (!q) return new Response("q is required", { status: 400 });
  if (q.length > MAX_QUERY_LEN) {
    return new Response(`q must be at most ${MAX_QUERY_LEN} characters`, { status: 400 });
  }

  const colorIdentityParam = url.searchParams.get("colorIdentity");
  const colorIdentity = colorIdentityParam
    ? (colorIdentityParam
        .toUpperCase()
        .split("")
        .filter((c) => VALID_COLORS.has(c)) as ManaColor[])
    : undefined;
  const excludeIdsParam = url.searchParams.get("excludeIds");
  const excludeIds = excludeIdsParam
    ? excludeIdsParam.split(",").filter(Boolean).slice(0, 200)
    : undefined;
  const limitParam = url.searchParams.get("limit");
  const parsedLimit = limitParam != null ? Number.parseInt(limitParam, 10) : NaN;
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(MAX_LIMIT, Math.max(1, parsedLimit))
    : undefined;

  try {
    const { results, timing } = await searchCardsByText(q, {
      colorIdentity,
      excludeIds,
      limit,
    });
    return Response.json({ results, timing });
  } catch (err) {
    return errorResponse(err);
  }
}
