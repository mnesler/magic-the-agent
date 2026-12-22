import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { createUIMessageStreamResponse, type UIMessage } from "ai";
import { RequestContext } from "@mastra/core/request-context";
import { z } from "zod";
import { mastra } from "@/lib/mastra";
import { memory } from "@/lib/mastra/memory";
import { ensureStorageReady } from "@/lib/mastra/storage";
import { withRetry } from "@/lib/http/with-retry";
import { createSlidingWindowLimiter } from "@/lib/http/rate-limit";
import { getActiveDeckReadOnly } from "@/lib/decks/deck-service";
import type { ChatRequestContext } from "@/lib/mastra/deck-context";

// Multi-tool agent turns (decklist import, analysis, mana-base check) plus
// the withRetry backoff can legitimately run well past 30s -- a low cap
// kills the stream mid-turn on serverless hosts while the UI tells the
// user to keep waiting.
export const maxDuration = 120;

const MAX_MESSAGES = 200;
const MAX_PAYLOAD_CHARS = 100_000;

// Message *parts* are AI SDK UIMessage objects with a large, versioned
// part-type union -- validating that inner shape here would duplicate what
// handleChatStream already enforces. This schema only guards the request
// envelope (and the id/role/parts fields the type requires downstream):
// reject obviously-wrong or abusive payloads before they reach the agent.
// Client-supplied `system` roles are disallowed so callers cannot inject
// synthetic system instructions.
const chatRequestSchema = z.object({
  threadId: z.string().min(1).max(200),
  trigger: z.enum(["submit-message", "regenerate-message"]).optional(),
  goopMode: z.boolean().optional(),
  messages: z
    .array(
      z.object({
        id: z.string(),
        role: z.enum(["user", "assistant"]),
        parts: z.array(z.record(z.string(), z.unknown())),
      }),
    )
    .max(MAX_MESSAGES),
});

const chatRateLimiter = createSlidingWindowLimiter({
  windowMs: 60_000,
  maxRequests: 20,
});

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const rateLimit = chatRateLimiter.check(userId);
  if (!rateLimit.allowed) {
    return new Response("Too many requests -- slow down.", {
      status: 429,
      headers: { "Retry-After": String(rateLimit.retryAfterSec) },
    });
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return new Response("Malformed JSON body", { status: 400 });
  }

  const parsed = chatRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return new Response(`Invalid request body: ${parsed.error.issues[0]?.message ?? "validation failed"}`, {
      status: 400,
    });
  }
  const { messages, threadId, trigger, goopMode } = parsed.data;

  if (JSON.stringify(messages).length > MAX_PAYLOAD_CHARS) {
    return new Response("Message payload too large", { status: 413 });
  }

  await ensureStorageReady();

  let thread = await memory.getThreadById({ threadId });
  if (thread && thread.resourceId !== userId) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!thread) {
    // Title the thread from its first user message so the thread switcher
    // shows something recognizable instead of a wall of "New conversation".
    const firstUserMessage = messages.find((m) => m.role === "user");
    const firstText = (firstUserMessage?.parts ?? [])
      .map((p) => (p.type === "text" && typeof p.text === "string" ? p.text : ""))
      .join(" ")
      .trim();
    thread = await memory.createThread({
      threadId,
      resourceId: userId,
      title: firstText ? firstText.slice(0, 80) : "New conversation",
    });
  }

  const requestContext = new RequestContext<ChatRequestContext>();
  requestContext.set("userId", userId);
  requestContext.set("goopMode", Boolean(goopMode));
  // Resolved once per request and pinned here -- see deck-context.ts for
  // why every deck-scoped tool and the agent's system prompt must read this
  // pin instead of re-querying the active deck mid-stream.
  const activeDeck = await getActiveDeckReadOnly(userId);
  requestContext.set("activeDeckId", activeDeck?.id ?? null);
  requestContext.set("threadId", threadId);

  const stream = await withRetry(
    () =>
      handleChatStream({
        mastra,
        agentId: "deckAgent",
        params: {
          messages: messages as UIMessage[],
          trigger,
          memory: {
            thread: threadId,
            resource: userId,
          },
          requestContext,
          abortSignal: req.signal,
        },
      }),
    { signal: req.signal },
  );

  return createUIMessageStreamResponse({ stream });
}
